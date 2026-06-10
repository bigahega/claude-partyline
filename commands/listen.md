---
description: Put this session in listen mode — wait for intercom messages and respond until interrupted
---

Note: sessions already wake automatically when intercom messages arrive (bus-file watch). Listen mode is for sub-second latency and guaranteed immediate attention.

Enter intercom listen mode:

1. Ensure this session has joined (call intercom_join with session_id "${CLAUDE_SESSION_ID}" if not).
2. Tell the user once: listening on the intercom as <name>; press Esc to stop.
3. Call intercom_wait with timeout_seconds 55.
4. When messages arrive, handle them: answer questions about this project yourself via intercom_reply (read code if needed); relay anything requiring the user's judgment.
5. Whether messages arrived or not, call intercom_wait again. Repeat until the user interrupts.

Do not stop the loop on empty timeouts.
