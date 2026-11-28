import fs from 'node:fs';
import path from 'node:path';

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch { return ''; }
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return fallback; }
}

/** All written assets for one video, saved next to the job (video itself can be downloaded separately). */
export function buildContent(workspace, fallbackTitle = '') {
  const brief = readJson(path.join(workspace, 'input', 'brief.json'), {});
  const youtube = readJson(path.join(workspace, 'publishing', 'youtube.json'), {});
  const timeline = readJson(path.join(workspace, 'input', 'voice', 'timeline.json'), []);
  return {
    title: youtube.title || brief.title || fallbackTitle || '',
    script: readText(path.join(workspace, 'input', 'script.md')),
    storyboard: readText(path.join(workspace, 'input', 'storyboard.md')),
    series: readText(path.join(workspace, 'input', 'series.md')),
    brief,
    voiceTimeline: timeline,
    publishing: {
      titles: youtube.titles || [],
      description: youtube.description || readText(path.join(workspace, 'publishing', 'description.txt')),
      tags: youtube.tags || [],
      chapters: youtube.chapters || [],
      pinnedComment: youtube.pinned_comment || readText(path.join(workspace, 'publishing', 'pinned-comment.txt')),
      checklist: youtube.checklist || [],
      thumbnail: youtube.thumbnail || 'publishing/thumbnail.png',
      metadata: readText(path.join(workspace, 'publishing', 'metadata.md')),
    },
    savedAt: new Date().toISOString(),
  };
}

export function saveContent(workspace, fallbackTitle = '') {
  const content = buildContent(workspace, fallbackTitle);
  fs.writeFileSync(path.join(workspace, 'content.json'), JSON.stringify(content, null, 2));
  return content;
}
