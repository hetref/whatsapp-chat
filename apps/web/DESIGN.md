# WaChat web UI

WaChat is a WhatsApp Business workspace. The inbox should make three things easy to spot at a glance — who needs a reply, which conversation is open, and whether the last message was delivered.

## Color and surfaces

The protected inbox uses sage green, warm paper, and stone neutrals. Keep the conversation canvas quiet so message text and unread counts stand out.

| Role | Light | Dark |
| --- | --- | --- |
| Inbox canvas | Warm paper `#FAF8F5` at low opacity | `#0C0F0D` |
| Composer surface | White at 85% | `#131915` at 85% |
| Input surface | White | `#18201B` |
| Main text | `stone-900` | `stone-100` |
| Supporting text | `stone-600` | `stone-400` |
| Dividers | `stone-200/80` | `stone-800/80` |
| Send action | `#5F7C65` with white text | Same |
| Send hover | `#526D57` | Same |

Use translucent sage for selected rows and reactions. Pair selection with a visible label, check, or weight change. Reserve amber for setup issues and destructive red for actions that remove data.

The shared theme in [globals.css](app/globals.css) defines a brighter primary green, `hsl(142 70% 45%)`. Preserve that default for shared controls. Apply the sage treatment locally when matching the inbox.

## Typography and spacing

Use Geist from the [root layout](app/layout.tsx). Keep headings short and use sentence case.

| Element | Suggested treatment |
| --- | --- |
| Page or setup heading | 20 px, semibold, tight tracking |
| Contact name | 14–16 px, semibold |
| Message body and form labels | 14 px, regular or medium |
| Composer text | 12 px on narrow screens, 14 px from `sm` |
| Dates and timestamps | 11–12 px, medium, muted |

Use a 4 px spacing scale. Keep related icons and labels 6–8 px apart. Give rows 12–16 px padding and separate form sections by 24 px. Use thin dividers between panes. Reserve strong shadows for overlays.

## Responsive inbox

Follow the split view in [the inbox page](app/protected/page.tsx).

| Viewport | Conversation list | Maximum bubble width |
| --- | --- | --- |
| Below 768 px | Full width, replaced by the open thread | 85% |
| 768–1023 px | 360 px | 70% |
| 1024–1279 px | 380 px | 70% |
| 1280 px and up | 410 px | 70% |

- Keep the thread flexible with `min-w-0`. Scroll the history independently so the composer stays reachable.
- On mobile, provide a back action that returns to the list. Preserve the search query and scroll position.
- In [conversation rows](components/chat/user-list.tsx), keep the timestamp and unread count visible. Truncate the preview before letting it push either off screen.
- In [the thread](components/chat/chat-window.tsx), align incoming messages left and outgoing messages right. Wrap long URLs and constrain media to the bubble. Center date separators in small rounded pills.
- Keep the composer input and send button 40 px high with `rounded-xl` corners. Give the input remaining space and prevent the send button from shrinking.

## Controls and feedback

Reuse [shared buttons](components/ui/button.tsx) and existing form controls. Give the main action a specific verb such as **Send template**. Use outline buttons for secondary actions and ghost buttons for toolbar icons.

| State | Recommended behavior |
| --- | --- |
| Loading | Reserve space for avatars and text so rows stay in place when data arrives. |
| No conversation selected | Invite the user to select a chat. Keep the list available. |
| No search results | Show the query and offer **Clear search**. |
| Setup required | Explain the missing connection and link to [setup](app/protected/setup/page.tsx). |
| Sending | Show pending status on the outgoing bubble and guard against duplicate sends. |
| Send failed | Keep the message visible and offer **Retry** beside it. |
| File drag | Highlight the drop area with a dashed sage border and a short instruction. |

## Review before shipping

- Test light and dark themes at 375, 768, 1024, and 1440 px.
- Check long contact names, multiline messages, media, and a conversation with no messages.
- Tab through search, chat selection, attachments, and send. Keep focus visible and label icon-only buttons.
- Provide text equivalents for delivery icons and announce send errors to screen readers.
- Check contrast against the rendered background, especially where translucent surfaces overlap.
