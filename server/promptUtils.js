'use strict';

/**
 * Strip the dashboard's launch-wrapper preamble and trailing model directives
 * from a stored prompt, leaving just what the user actually typed.
 * CommonJS mirror of stripWrapper in src/utils/projectEvents.js.
 */
function stripWrapper(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let p = raw;
  if (/^Create an agent team for the following task/.test(p)) {
    const taskMarker = p.indexOf('\nTask:\n');
    if (taskMarker >= 0) {
      p = p.slice(taskMarker + '\nTask:\n'.length);
    } else {
      const sep = p.indexOf('\n\n');
      if (sep > 0) p = p.slice(sep + 2);
    }
  }
  p = p.replace(/\n+When spawning sub-agents via the Agent tool[\s\S]*$/i, '');
  p = p.replace(/\n+Per-agent model overrides[\s\S]*$/i, '');
  return p.trim();
}

module.exports = { stripWrapper };
