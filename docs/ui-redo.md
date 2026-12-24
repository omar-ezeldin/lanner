# The new UI (22 Dec 2026)

Written before the code; every screen is held to it. Colours and sizes live in `frontend/src/index.css`.

- **Job**: The daily WhatsApp on the desktop. First thing seen: who wrote, then the open conversation.
- **Layout**: a narrow rail with the accounts, one list pane, one conversation. Everything that belongs to the list (archive, new chat, settings) slides over the list, so the conversation never goes away.
- **Genre**: quiet tool with WhatsApp's habits: green, bubbles, a drawn wallpaper, ticks.
- **Colours**: green-tinted neutrals; one green, only for "do this", "new" and your own bubbles.
- **Type**: Plus Jakarta Sans, IBM Plex Sans Arabic beside it. 12, 14, 15, 20 px. Weights 400 and 600.
- **The one own thing**: the wallpaper, drawn from Lanner's name: the falcon and its desert, with palms, tents, lanterns, clay pots and moons.

## Behaviour
- Dragging over the empty space beside the messages chooses them (`useDragSelect.ts`); the bar for them takes the place of the message box. From inside a bubble a drag marks letters, a double click beside it answers.
- The microphone starts with the press of Space, before it is known whether it is held (`useHoldSpace.ts`). Settings can keep it open while Lanner is in front; off unless chosen.
- Opening the app or a chat puts the cursor in the message box; a letter typed anywhere lands there.
- No question where an undo can do it: archive, delete, mute.
- Search in the list finds messages too.
- Every icon-only button has a name; everything a right click does is also behind a visible button.
- Esc closes one layer at a time.

## Motion
Everything that opens or changes has a way back, on the same path. Only `transform`, `opacity` and `clip-path`, so it runs at the screen's own rate.

| Kind | In | Back |
|---|---|---|
| Pane (list, info) | slides in, the conversation glides with it | the same, reversed |
| Page over the list (settings, new chat, archive) | slides over from the rail | slides back |
| Menu, picker | grows out of what opened it | shrinks into it |
| Strip on the message box (reply, edit, files) | rises from behind it | sinks behind it |
| Message | grows from its own corner | becomes "deleted", and undo turns it back |
| Photo | flies out of the bubble | flies back into it |
| Theme | a circle opens from the button | the circle closes into it |
| Chosen chat, chosen filter | the mark travels | travels back |
