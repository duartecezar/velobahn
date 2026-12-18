# Velobahn app icon · 18 December 2026

A saddle on the left and a raised handlebar on the right turn a bike frame into a lowercase **v**. Follow the line down and back up. The ring at the bend is both the bike’s crank and a station on a route map. The bike stays with the rider through the train leg.

The white mark (`--accent-fg`, `#ffffff`) sits on bike-route indigo (`BIKE_COLOR` and `.chip-bike`, `#4357f0`). That gives the mark 5.44∶1 contrast. The tile also stands out against the app’s dark background (`--bg`, `#111827`) at 3.26∶1. Green and blue service colours stay with the routes they identify.

## With the name

Place the icon to the left of **Velobahn**, with a capital V and lowercase b. Keep the existing bold type. Centre the tile on the capital V vertically and leave a quarter of the tile width between them. Use a 32 px tile beside the README heading. In the social preview, use a tile about 1.3 times the capital height beside the white name on navy. Leave the phone images clear.

## Render checks

I rendered the SVGs with Sharp on white and navy. At 180 px the saddle and handlebar stayed distinct under a rounded square crop. At 29 and 32 px the v and open ring remained clear. The favicon uses a simpler saddle and a larger ring on a 32-unit grid. At 16 px the ring stayed open, though the saddle reads as a short bar.

Both 1024 px launcher masters rendered fully opaque at 180, 192 and 512 px. The maskable version scales the mark to 74% around the centre. Its outermost visible pixel was 393 px from the centre, inside the 409.6 px safe radius. I also checked a circular crop at 180 px. These were rendered previews, without a device install.
