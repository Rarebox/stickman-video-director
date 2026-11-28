import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const fail = message => { throw new Error('B4 storyboard coverage: ' + message); };
const text = value => typeof value === 'string' && value.trim().length > 0;
const norm = value => String(value || '').toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
const sha = value => crypto.createHash('sha256').update(value).digest('hex');

function layersOf(layers, out = []) {
  for (const layer of Array.isArray(layers) ? layers : []) {
    out.push(layer);
    if (layer && typeof layer === 'object') layersOf(layer.children || layer.layers, out);
  }
  return out;
}

function parseStoryboard(source) {
  const matches = [...source.matchAll(/^###\s+(S\d+)\b.*$/gm)];
  if (!matches.length) fail('storyboard must contain ### S001 style scene headings');
  return matches.map((match, index) => {
    const start = match.index + match[0].length;
    const end = index + 1 < matches.length ? matches[index + 1].index : source.length;
    const body = source.slice(start, end);
    const labels = [];
    for (const line of body.split(/\r?\n/)) {
      if (!/^\s*(Aksiyon|Karakter\/Prop)\s*:/i.test(line)) continue;
      for (const quoted of line.matchAll(/["“](.*?)["”]/g)) {
        const label = quoted[1].trim();
        if (label && !labels.some(item => norm(item) === norm(label))) labels.push(label);
      }
    }
    return {id: match[1], labels};
  });
}

export function checkB4StoryboardCoverage(project, storyboardSource, {rangeEnd = project.rangeEnd ?? project.duration} = {}) {
  if (!text(storyboardSource)) fail('storyboard source is empty');
  const scenes = parseStoryboard(storyboardSource);
  const coverage = project.storyboard_coverage;
  if (!coverage || typeof coverage !== 'object' || Array.isArray(coverage)) fail('project.json needs storyboard_coverage');
  if (!text(coverage.author_id)) fail('storyboard_coverage.author_id is required');
  if (coverage.source_sha256 !== sha(storyboardSource)) fail('storyboard source changed; refresh source_sha256 and review coverage');
  if (!Array.isArray(coverage.beats) || !coverage.beats.length) fail('storyboard_coverage.beats is required');

  const shots = Array.isArray(project.shots) ? project.shots : [];
  const beats = new Map();
  for (const beat of coverage.beats) {
    if (!text(beat?.id)) fail('every coverage beat needs an id');
    if (beats.has(beat.id)) fail('duplicate coverage beat ' + beat.id);
    beats.set(beat.id, beat);
    if (!Array.isArray(beat.shot_indices) || !beat.shot_indices.length) fail(beat.id + ' needs shot_indices');
    if (new Set(beat.shot_indices).size !== beat.shot_indices.length) fail(beat.id + ' has duplicate shot_indices');
    for (const index of beat.shot_indices) {
      if (!Number.isInteger(index) || index < 0 || index >= shots.length) fail(beat.id + ' references unknown shot ' + index);
    }
    if (!Array.isArray(beat.required_elements) || !beat.required_elements.length) fail(beat.id + ' needs required_elements');
    const elementIds = new Set();
    for (const element of beat.required_elements) {
      if (!text(element?.id)) fail(beat.id + ' has a required element without id');
      if (elementIds.has(element.id)) fail(beat.id + ' duplicates required element ' + element.id);
      elementIds.add(element.id);
      if (!['text', 'signage', 'prop', 'character', 'environment', 'action'].includes(element.kind)) fail(beat.id + '/' + element.id + ' has invalid kind');
      if (!text(element.label)) fail(beat.id + '/' + element.id + ' needs label');
      if (!Array.isArray(element.layer_ids) || !element.layer_ids.length) fail(beat.id + '/' + element.id + ' needs layer_ids');
      if (new Set(element.layer_ids).size !== element.layer_ids.length) fail(beat.id + '/' + element.id + ' has duplicate layer_ids');
      if (!Number.isFinite(element.visible_at) || element.visible_at < 0) fail(beat.id + '/' + element.id + ' needs visible_at');
      if (!['layer_text', 'baked_image', 'scene'].includes(element.rendering)) fail(beat.id + '/' + element.id + ' needs rendering');
      if (element.status !== 'pass') fail(beat.id + '/' + element.id + ' must pass visual storyboard review before preview');
      if (!text(element.observation) || element.observation.trim().length < 8) fail(beat.id + '/' + element.id + ' needs a concrete visual observation');
    }
  }

  for (const scene of scenes) {
    const beat = beats.get(scene.id);
    if (!beat) fail('missing storyboard beat ' + scene.id);
    for (const label of scene.labels) {
      const covered = beat.required_elements.some(element =>
        ['text', 'signage'].includes(element.kind) && norm(element.label) === norm(label));
      if (!covered) fail(scene.id + ' missing required visible label ' + JSON.stringify(label));
    }
  }

  const scopedShots = shots.filter(shot => shot.start < rangeEnd);
  const coveredShots = new Set();
  for (const beat of beats.values()) {
    for (const index of beat.shot_indices) {
      if (index < scopedShots.length && scopedShots[index].start < rangeEnd) {
        if (coveredShots.has(index)) fail('shot ' + index + ' is covered by more than one storyboard beat');
        coveredShots.add(index);
      }
    }
  }
  for (let index = 0; index < scopedShots.length; index += 1) {
    if (!coveredShots.has(index)) fail('shot ' + index + ' has no storyboard beat');
  }

  for (const beat of beats.values()) {
    const beatShots = beat.shot_indices.map(index => shots[index]);
    const available = new Map();
    for (let index = 0; index < beatShots.length; index += 1) {
      for (const layer of layersOf(beatShots[index]?.layers)) {
        if (layer?.id) available.set(layer.id, {layer, shotIndex: beat.shot_indices[index]});
      }
    }
    for (const element of beat.required_elements) {
      if (element.visible_at >= rangeEnd) continue;
      const shotIndex = beat.shot_indices.find(index => element.visible_at >= shots[index].start && element.visible_at < shots[index].end);
      if (shotIndex === undefined) fail(beat.id + '/' + element.id + ' visible_at is outside its declared shots');
      const atShot = new Map(layersOf(shots[shotIndex].layers).filter(layer => layer?.id).map(layer => [layer.id, layer]));
      for (const id of element.layer_ids) {
        if (!available.has(id)) fail(beat.id + '/' + element.id + ' references unknown layer ' + id);
      }
      if (!element.layer_ids.some(id => atShot.has(id))) fail(beat.id + '/' + element.id + ' has no layer visible at ' + element.visible_at);
      if (element.rendering === 'layer_text') {
        const exact = element.layer_ids.some(id => {
          const layer = atShot.get(id);
          return layer?.type === 'text' && norm(layer.text) === norm(element.label);
        });
        if (!exact) fail(beat.id + '/' + element.id + ' needs a visible text layer matching ' + JSON.stringify(element.label));
      }
    }
  }

  return {
    schema: 1,
    status: 'pass',
    source_sha256: coverage.source_sha256,
    beats: beats.size,
    required_elements: coverage.beats.reduce((sum, beat) => sum + beat.required_elements.length, 0),
    checked_shots: scopedShots.length,
    checked_seconds: rangeEnd,
    note: 'Declared storyboard elements and layer bindings checked; visual observations remain author declarations, not independent aesthetic acceptance.',
  };
}

export function storyboardPathForProject(projectFile) {
  return path.join(path.dirname(projectFile), '..', 'input', 'storyboard.md');
}

export function readStoryboardForProject(projectFile) {
  const file = storyboardPathForProject(projectFile);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}
