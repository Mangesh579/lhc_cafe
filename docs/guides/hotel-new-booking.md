---
id: hotel-new-booking
title: Make a hotel booking
area: Hotel
page: /hotel
for: Reception and supervisors
permissions: hotel_desk:edit
needs: Change on "Hotel: bookings, check-in and check-out"
keywords: booking, reservation, room, guest, hotel, stay, nights, arrival, departure, rate
synonyms: book a room, reserve a room, new booking, room for tonight, Booking.com, Agoda, Airbnb, कोठा, कोठा बुक, बुकिङ
related: pos-take-order, purchase-supplier-bill
---
## Steps

1. Open **Hotel** from the menu. It opens on **Front desk**, tab **Today**.
2. Press **+ New booking**.
3. Under **The stay**, set **Arrival** (the day the guest comes) and **Departure** (the day they leave).
4. In **Channel**, keep **Direct** for a guest who called, wrote or came to the desk. For a booking from a website, choose that website and type its reference if you have it.
5. In **Room**, choose one of the rooms. Only free rooms can be chosen; a room that is taken says "booked" or "guest in house".
6. Type the number of **Adults** and **Children**. A room that is too small for that many guests cannot be chosen.
7. Under **The guest**, type the **Guest name**. **Phone** and **Email** help later: a phone that belongs to a customer puts the booking on their record.
8. The guest's ID can be typed now or at check-in. It is needed at check-in.
9. Under **Price and notes**, leave **Rate per night (optional)** empty to use the hotel's rate. Choose **USD** in **Currency** only for a guest who pays in dollars.
10. Tick **Breakfast included** if the price includes breakfast.
11. Anything the desk must remember (airport pickup, late arrival) goes in **Notes**.
12. Press **Save booking**. A message says "Booking #... saved".

## What can go wrong

- **Save booking is grey.** The reason is written next to it: "Choose a room first." or "Type the guest's name first.".
- **No room can be chosen.** Every room is taken on those dates. Check the dates, or look at **Bookings** to see which nights are free.
- **"Not booked"** with a reason. Someone else may have booked the room a moment ago. Read the reason, choose another room and press **Save booking** again.
- **"... night(s) have no rate yet".** The booking is saved, but the hotel has no rate for those nights. Tell the admin, or type the agreed price in **Rate per night (optional)** next time.
- **The guest wants a different price.** A different price on a direct booking needs the admin. A website's contract price can be typed.
- **The guest is already at the desk.** Make the booking for today, then press **Check in** on **Today**.
