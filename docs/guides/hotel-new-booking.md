---
id: hotel-new-booking
title: Make a hotel booking
area: Hotel
page: /hotel
for: Reception and supervisors
permissions: hotel_desk:edit
needs: Change on "Hotel: bookings, check-in and check-out"
before: Know the arrival and departure days, how many guests, and the guest's name.
keywords: booking, reservation, room, guest, hotel, stay, nights, arrival, departure, rate
synonyms: book a room, room for tomorrow, wants a room, reserve a room, new booking, room for tonight, Booking.com, Agoda, Airbnb, कोठा, कोठा बुक, बुकिङ
related: pos-take-order, purchase-supplier-bill
---
## Steps

1. Open **Hotel** from the menu. It opens on **Front desk**, tab **Today**.
2. Press **+ New booking**.
3. Set **Arrival** (the day the guest comes).
4. Set **Departure** (the day they leave).
5. In **Channel**, keep **Direct** for a guest who called, wrote or came to the desk.
   - Only if it came from a website: choose that website and type its reference if you have it.
6. Type the number of **Adults** and **Children**.
7. In **Room**, choose a free room. A room that is taken says "booked" or "guest in house".
8. Type the **Guest name**.
   - Only if you have them: **Phone** and **Email**. A phone that belongs to a customer puts the booking on their record.
9. Press **Save booking**. A message says "Booking #... saved".

Only if you need them, before step 9:
- A price other than the hotel's rate: **Rate per night (optional)**. Choose **USD** in **Currency** only for a guest who pays in dollars.
- Breakfast in the price: tick **Breakfast included**.
- Something the desk must remember (airport pickup, late arrival): **Notes**.
- The guest's ID can be typed now or at check-in. It is needed at check-in.

## What can go wrong

- **Save booking is grey.** The reason is written next to it: "Choose a room first." or "Type the guest's name first.".
- **No room can be chosen.** Every room is taken on those dates, or too small for that many guests. Check the dates, or look at **Bookings** to see which nights are free.
- **"Not booked"** with a reason. Someone else may have booked the room a moment ago. Read the reason, choose another room and press **Save booking** again.
- **"... night(s) have no rate yet".** The booking is saved, but the hotel has no rate for those nights. Tell the admin, or type the agreed price in **Rate per night (optional)** next time.
- **The guest wants a different price.** A different price on a direct booking needs the admin. A website's contract price can be typed.
- **The guest is already at the desk.** Make the booking for today, then press **Check in** on **Today**.
