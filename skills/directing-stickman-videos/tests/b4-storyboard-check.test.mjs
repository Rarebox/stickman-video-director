import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {checkB4StoryboardCoverage} from '../scripts/b4-storyboard-check.mjs';

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const storyboard = `### S001
Aksiyon: Vagon duvarındaki "60 m" tabelası okunur.
Karakter/Prop: Oturan çubuk adam, tren vagonu.

### S002
Aksiyon: Telefon ekranında "Çekmiyor" yazar.
Karakter/Prop: Çubuk adam, telefon.
`;

function fixture() {
  return {
    duration: 6,
    rangeEnd: 6,
    shots: [
      {start: 0, end: 3, layers: [
        {id: 'car', type: 'image', path: 'car.png'},
        {id: 'sign', type: 'text', text: '60 m', x: 10, y: 10, size: 20},
      ]},
      {start: 3, end: 6, layers: [
        {id: 'phone-scene', type: 'image', path: 'phone.png'},
        {id: 'phone-text', type: 'text', text: 'ÇEKMİYOR', x: 10, y: 10, size: 20},
      ]},
    ],
    storyboard_coverage: {
      author_id: 'test-director',
      source_sha256: sha(storyboard),
      beats: [
        {id: 'S001', shot_indices: [0], required_elements: [
          {id: 'depth-sign', kind: 'signage', label: '60 m', layer_ids: ['sign'], visible_at: 1.2, rendering: 'layer_text', status: 'pass', observation: 'The 60 m placard is readable on the carriage wall.'},
          {id: 'carriage', kind: 'environment', label: 'train carriage', layer_ids: ['car'], visible_at: 0.5, rendering: 'scene', status: 'pass', observation: 'The carriage interior is visible around the character.'},
        ]},
        {id: 'S002', shot_indices: [1], required_elements: [
          {id: 'phone-message', kind: 'text', label: 'Çekmiyor', layer_ids: ['phone-text'], visible_at: 4.2, rendering: 'layer_text', status: 'pass', observation: 'The no-signal message is visible on the phone screen.'},
        ]},
      ],
    },
  };
}

test('B4 storyboard coverage accepts complete scene, label and layer bindings', () => {
  const result = checkB4StoryboardCoverage(fixture(), storyboard);
  assert.equal(result.status, 'pass');
  assert.equal(result.beats, 2);
  assert.equal(result.checked_shots, 2);
});

test('B4 storyboard coverage rejects a missing required visible label', () => {
  const project = fixture();
  project.storyboard_coverage.beats[0].required_elements = project.storyboard_coverage.beats[0].required_elements.filter(item => item.id !== 'depth-sign');
  assert.throws(() => checkB4StoryboardCoverage(project, storyboard), /missing required visible label/);
});

test('B4 storyboard coverage rejects unknown layer references', () => {
  const project = fixture();
  project.storyboard_coverage.beats[1].required_elements[0].layer_ids = ['missing-phone-layer'];
  assert.throws(() => checkB4StoryboardCoverage(project, storyboard), /unknown layer/);
});

test('B4 storyboard coverage rejects uncovered shots and stale source hashes', () => {
  const project = fixture();
  project.storyboard_coverage.beats[1].shot_indices = [0];
  assert.throws(() => checkB4StoryboardCoverage(project, storyboard), /more than one storyboard beat|no storyboard beat/);
  const stale = fixture();
  stale.storyboard_coverage.source_sha256 = sha('old storyboard');
  assert.throws(() => checkB4StoryboardCoverage(stale, storyboard), /source changed/);
});
