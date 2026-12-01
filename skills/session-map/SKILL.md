---
name: session-map
description: >-
  Opens the interactive real-time Session Map visualizing Antigravity agent tool calls,
  10 activity stations, animated pulses, route trails, and context window saturation.
  Activate when the user invokes /session-map or asks to open, view, or visualize the session map.
---

# Session Map Skill

When the user invokes `/session-map` or asks to visualize live agent activity, open the session map, inspect tool calls, or check context saturation:

1. Call the MCP tool `open_session_map` (from the `session-map` MCP server) with `{}` (or an optional `conversationId`) so it opens the live active session map.
2. If the user only asks for a compact text summary of activity/context usage without opening the visual UI, call `get_session_summary`.
3. Never expose raw secrets or sensitive values from transcripts — all tool outputs from `session-map` are already privacy-sanitized.
