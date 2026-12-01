// [CC-023] "Your next step" strip - display helpers (pure).

// Each step: 'done' (before the current one), 'current', or 'todo'.
export function stepStates(steps, current) {
  return (steps || []).map((label, i) => ({ label, n: i + 1, state: i + 1 < current ? 'done' : i + 1 === current ? 'current' : 'todo' }));
}

// Box colour per tone: action (blue), wait (grey), problem (red), done (green).
export function toneClass(tone) {
  return { action: 'action', wait: 'wait', problem: 'problem', done: 'done' }[tone] || 'wait';
}

export function toneLabel(tone) {
  return { action: 'Your move', wait: 'Nothing to do now', problem: 'Needs you', done: 'Finished' }[tone] || '';
}
