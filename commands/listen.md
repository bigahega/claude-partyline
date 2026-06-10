---
description: Poll for intercom messages (only needed without the channel flag)
---

Note: sessions launched with the intercom channel flag are woken automatically when messages arrive — this loop is only for sessions running the intercom server without the channel flag.

Enter polling mode:

1. Ensure this session has joined (intercom_join if not).
2. Tell the user once: listening on the intercom as <name>; press Esc to stop.
3. Call intercom_wait with timeout_seconds 55.
4. When messages arrive, handle them: answer questions about this project yourself via intercom_reply (read code if needed); relay anything requiring the user's judgment.
5. Whether messages arrived or not, call intercom_wait again. Repeat until the user interrupts.

Do not stop the loop on empty timeouts.
