---
id: users-disable-login
title: Disable a login
area: Admin and settings
page: /users
for: The admin
adminOnly: true
needs: Only the admin (users are fixed in the app, not in Page access)
before: The person has left, is on a break, or must not use the app for now. You cannot disable your own login.
keywords: disable, enable, switch off, deactivate, staff left, block, stop access, turn on again
synonyms: staff left the job, block his login, stop her from signing in, let him sign in again, लगइन बन्द
related: users-reset-password, users-add-login, activity-log
---
## Steps

1. Open **Users** from the menu.
2. On the person's row, press **Disable**.
3. Read the question, then press **Disable** with their name.
   - Only if they are signed in somewhere: they are signed out at their next tap.
4. Check the row: it says **Disabled** with your name and the day.
   - Only if they come back: press **Enable** on their row. They sign in with the same password.

## What can go wrong

- **"You cannot disable your own login."** Ask another admin.
- **"This is the last admin: make someone else admin first."** Give another login the admin role first.
- **They see "This login is disabled. Ask the admin to enable it."** That is the switch working. Press **Enable** if they may come back.
- **You want the login gone for good.** Press the bin (**Delete**) instead. It deletes the login for good only if it has no history; a login with attendance history is kept and switched off.
- **The row has no Disable button.** It was removed before Disable existed. Press **Edit** to give it a role, then **Reset password**.
