# Backups

## Automatic backups

The server backs up the database twice a day, at 14:00 and 22:00 Nepal time. Each backup:

- is checked;
- is copied to Google Drive (Drive keeps every copy);
- updates the **backup stamp**: the time, the file name and its size.

The Owner page warns the admin when the last backup is more than 26 hours old. A failed backup emails the admin.

## The Backups card (Owner page)

The card shows the last backup's time and size, any request waiting or running, and the last result.

- **The admin** sees two buttons:
  - **Back up now**: a regular backup, at once.
  - **Fiscal-year archive (2083-84)**: a backup that is also kept in its own fiscal-year folder, on the server and on Drive, and is never deleted. The label is the current Nepali fiscal year, worked out by the app.
- **The accountant** sees the card but has no buttons.

What happens after you press a button:

1. The app writes a request. The server checks for requests every minute.
2. While it waits, the card shows "Waiting to start". While the backup runs, it shows "Running".
3. The card says **Done** only when the server reports the backup succeeded. If it failed, the card shows the error, and the admin gets the usual failure email.
4. Only one request at a time: a second press is refused until the first one is finished.

The button only asks the server to run its own backup. The app never runs the backup itself.

## Restoring

A restore is done on the server, never from the app, by [who restores: name and phone], following the restore steps in the IRD pack (README). Restore only after a backup of the current state.
