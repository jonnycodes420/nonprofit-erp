# Steward stock photos

Every photo here is bundled with Steward and offered to every organization as a starting picture (EDITOR-1). Each is under the [Unsplash License](https://unsplash.com/license): free for commercial use, no permission or attribution required. We credit the photographers anyway. Nothing here shows a recognizable public figure or a logo; each was looked at before it was added.

A photo added here needs a row here, and a row needs its file: `tests/lib/stockPhotosCheck.js` checks both ways. Thumbnails in `thumbs/` are the same photos made small for the picker.

Every row is one photo, checked on its own page (FIX-60). **Photo ID** is the Unsplash ID at the end of the Source URL. **Checked** is the day that page was opened and found to name this photographer, say "Free to use under the Unsplash License" and offer a free download (an Unsplash+ photo is not free and never goes here), and the day the image that ID serves was compared with the file. **Fingerprint** is a 256-bit difference hash of that served image (17×16 grayscale, left > right); the check recomputes it from the file and fails when they are more than 60 bits apart. To add a photo, do the same three checks and fill these three columns.

| File | Group | Photographer | Photo ID | Source | License | Checked | Fingerprint | Alt text |
|---|---|---|---|---|---|---|---|---|
| animals/horses-meadow-mountains.jpg | animals | Holly Mandarich | kCpCd6oQTCw | https://unsplash.com/photos/group-of-horses-standing-on-field-kCpCd6oQTCw | Unsplash License | 2026-10-30 | 806fc8ff803f063f485c30be801d449e194a19d706d60ec904ef82bf227f0269 | Horses grazing in a wide meadow below mountains |
| animals/three-horses-field.jpg | animals | Annika Treial | e4WUwbcur7Y | https://unsplash.com/photos/three-horses-on-green-ground-e4WUwbcur7Y | Unsplash License | 2026-10-30 | 080000022002040200242a5005a42d316f16c6366d436d2ccc8cb21ebd994cd9 | Three horses meeting in an open field |
| animals/white-horse-running.jpg | animals | Helena Lopes | lIeqGEdvex0 | https://unsplash.com/photos/running-white-horse-lIeqGEdvex0 | Unsplash License | 2026-10-30 | 32073025442f4c4998b19d3a3278427841799269b23d433d135ccb41b1c239c3 | A white horse running along the edge of a wood |
| animals/dog-on-grass.jpg | animals | Olga Nayda | f6v_Q0WXEK8 | https://unsplash.com/photos/f6v_Q0WXEK8 | Unsplash License | 2026-10-30 | a9f8a7518c70487862588d9c4b964956d91e581b1a71936cb2f06c90651047a1 | A tan dog sitting on the grass, looking up |
| animals/horses-at-dawn.jpg | animals | Janko Ferlič | -pP8Yy3ARaU | https://unsplash.com/photos/silhouette-of-horses-on-field-during-sunset--pP8Yy3ARaU | Unsplash License | 2026-10-30 | 001f00ff00ff00ff00ff80ff007f017503ff6e716c6408a3182400c6086b43c8 | Horses in a misty field at sunrise |
| kids/balloon-in-the-park.jpg | kids | Alaric Sim | 0N4UJja6jEU | https://unsplash.com/photos/two-girls-playing-balloon-0N4UJja6jEU | Unsplash License | 2026-10-30 | df2bdf3ee635ef2e6f38367676727e6c3e7e6edf2ebf959d958b85c683514bd1 | Two children chasing a red balloon on the grass |
| kids/rope-swing.jpg | kids | Annie Spratt | fBrGckWLQ0Q | https://unsplash.com/photos/boy-holding-on-swing-bench-fBrGckWLQ0Q | Unsplash License | 2026-10-30 | 21e041f059e0016081404d605662466b5a465a96d99e899f199f60dc107f24dd | A child on a rope swing in the woods |
| kids/running-in-spring.jpg | kids | Stephen Andrews | GthU0larYtA | https://unsplash.com/photos/a-young-girl-is-running-in-the-grass-GthU0larYtA | Unsplash License | 2026-10-30 | 003f00bf00ff09bd093d0f2d3d3d6d3b87390531039d82d6021600ad9166c5c7 | A child in a lilac coat leaping off a rock onto the grass |
| kids/hammock-in-the-woods.jpg | kids | Alexandr Podvalny | bh476ojZw2g | https://unsplash.com/photos/a-group-of-kids-sitting-in-a-hammock-in-the-woods-bh476ojZw2g | Unsplash License | 2026-10-30 | 3b791a3b123d131d13bc14ab3c13447b65391d210e754c51331a3d4d164bb1ca | Children playing in a rope hammock in the woods |
| kids/friends-in-tall-grass.jpg | kids | Laura Ohlman | sW6TRpgZLMw | https://unsplash.com/photos/three-children-are-sitting-in-a-field-of-tall-grass-sW6TRpgZLMw | Unsplash License | 2026-10-30 | 409e6017121b151b1b0d1cee94ed29450d4b072fa137093f0c4f086f043f0e56 | Two small children seen from behind under green trees |
| food/tomatoes-shared.jpg | food | Elaine Casap | qgHGDbbSNm8 | https://unsplash.com/photos/bowl-of-tomatoes-served-on-person-hand-qgHGDbbSNm8 | Unsplash License | 2026-10-30 | 3527330e130e0e031d031d4329c36263136338e71c4a0cca470e073d237f8cef | One pair of hands passing a bowl of tomatoes to another |
| food/fresh-vegetables.jpg | food | Megan Thomas | xMh_ww8HN_Q | https://unsplash.com/photos/bundle-of-assorted-vegetable-lot-xMh_ww8HN_Q | Unsplash License | 2026-10-30 | 169f19c31be30ad28a968b87c641389329b7286f484f09a7216f495f495f406f | Baskets of carrots, cucumbers and peppers |
| food/sorting-donations.jpg | food | Joel Muniz | 3k3l2brxmwQ | https://unsplash.com/photos/volunteers-sorting-canned-food-donations-3k3l2brxmwQ | Unsplash License | 2026-10-30 | f06064606e6070e467b4073419fa6bd2667316f31cc526a73667599b61ff4496 | Volunteers sorting donated food |
| food/packing-grocery-bags.jpg | food | Ismael Paramo | Cns0h4ypRyA | https://unsplash.com/photos/women-packing-food-bags-at-distribution-Cns0h4ypRyA | Unsplash License | 2026-10-30 | 7a67368ef9995991798179836b9377336b60cb04cd0cdf8293189764343429b4 | Volunteers packing grocery bags under a canopy |
| food/bags-ready.jpg | food | Claudia Raya | 1VOx-Ffbd9w | https://unsplash.com/photos/a-large-amount-of-brown-paper-bags-1VOx-Ffbd9w | Unsplash License | 2026-10-30 | 4a0419526652a21d3524a6c4a934111c7c4a2cc28da68c4438c51344e7c4cfcc | Rows of filled paper grocery bags ready to go out |
| faith/sunday-service.jpg | faith | Josh Applegate | ToKSfdmznKg | https://unsplash.com/photos/people-sitting-on-chair-in-church-ToKSfdmznKg | Unsplash License | 2026-10-30 | 90226cc978c132d1729170d178e1786168612ac954609066b04930dc3bb4ba92 | A congregation gathered in a stone church |
| faith/white-nave.jpg | faith | Justin Main | UEesKwR8ccY | https://unsplash.com/photos/cathedral-interior-UEesKwR8ccY | Unsplash License | 2026-10-30 | aa8e9b75533d6b1b297a31e62d4a6e586cd653165312469608ff017f027e06bf | The long white nave of a church |
| faith/stained-glass-light.jpg | faith | Daniel McCullough | yJj-x3bBSao | https://unsplash.com/photos/stained-glass-installed-in-wall-yJj-x3bBSao | Unsplash License | 2026-10-30 | 0b258cc688e4886c886c88ec886c886ca8eca8ecba86a86ad0fc8336261b049f | Light through stained glass windows |
| faith/wooden-chapel.jpg | faith | Debby Hudson | sgdyBq6kheQ | https://unsplash.com/photos/cathedral-interior-sgdyBq6kheQ | Unsplash License | 2026-10-30 | 3313a619cf1ced4c7eb1dcc34d494f114f19cf00ee603f3eca09260a440be429 | Wooden pews under a timber roof |
| faith/quiet-pews.jpg | faith | Mateus Campos Felipe | go_b8XV21f0 | https://unsplash.com/photos/wooden-church-pews-in-church-go_b8XV21f0 | Unsplash License | 2026-10-30 | c0df404f393719271b1f1d1f491f4b1b403a68e96cd990ff8077207f403b003f | Empty pews in a quiet church |
| arts/first-painting.jpg | arts | Mike Fox | Ym301WfcEkE | https://unsplash.com/photos/Ym301WfcEkE | Unsplash License | 2026-10-30 | e25f6ca3f427f827fc27fc27f8d7f8c7b097b097b027f42792278ca7dd27f823 | A child painting at an easel |
| arts/brushes-and-color.jpg | arts | Anna Kolosyuk | D5nh6mCW52c | https://unsplash.com/photos/D5nh6mCW52c | Unsplash License | 2026-10-30 | 24988cdcb164713131a021930b3cd63107370f7c0f601f80bc0059005e223c03 | Paintbrushes and bright paint on canvas |
| arts/painting-outdoors.jpg | arts | Jade Stephens | WhVO1xKiDVw | https://unsplash.com/photos/WhVO1xKiDVw | Unsplash License | 2026-10-30 | 60311e3016611849082401de16da01e44f9c459e2187200dc90cc3cc79b07c08 | A painter at work on a landscape |
| arts/palette.jpg | arts | Andres Perez | se0GXEsgtPk | https://unsplash.com/photos/se0GXEsgtPk | Unsplash License | 2026-10-30 | 381ce07783db1f29fc24f0b2c61c0c0fe383c3c6c6749668f27c76381247873e | A paint palette with brushes |
| arts/art-table.jpg | arts | Liana S | 2lAF0SmCEKM | https://unsplash.com/photos/2lAF0SmCEKM | Unsplash License | 2026-10-30 | 0cce0e8e993f433f667f668f56cf3ccf4cc74897188f918b91272189338d1bc3 | A table covered in paintings and art supplies |
| health/nurse-on-the-ward.jpg | health | JESHOOTS.COM | l0j0DHVWcIE | https://unsplash.com/photos/l0j0DHVWcIE | Unsplash License | 2026-10-30 | 969e94dc9cc999598d5988cd90ccd86cd878d8f870f1f8f1d9696c893f191a9d | A nurse with a stethoscope on a hospital ward |
| health/heart-stethoscope.jpg | health | Patty Brito | Y-3Dt0us7e0 | https://unsplash.com/photos/Y-3Dt0us7e0 | Unsplash License | 2026-10-30 | 0c442cc40c849ac49a4c1864362c366c343c25343134314c31cc348c312c748c | A stethoscope held in the shape of a heart |
| health/checkup.jpg | health | CDC | Y2lUjUiay-o | https://unsplash.com/photos/Y2lUjUiay-o | Unsplash License | 2026-10-30 | d93b34ab65ab713cb3941d862d920c720c021b2413242f094e21188738b37cfd | A health worker checking a woman's blood pressure |
| health/care-team.jpg | health | Nappy | vkqr2zpOPhQ | https://unsplash.com/photos/vkqr2zpOPhQ | Unsplash License | 2026-10-30 | 890e8d1e8d1e8d96878583a9073b073307330f2f0f4d064d024d024d8649de49 | Two clinicians in scrubs and a white coat |
| health/scrubs-and-stethoscope.jpg | health | Nappy | 6LV3V1gLrP8 | https://unsplash.com/photos/6LV3V1gLrP8 | Unsplash License | 2026-10-30 | 7c0359314330633861385138417808ec08a41bf21af612f412fc16f815f825f8 | A clinician in blue scrubs with a stethoscope |
| community/painting-together.jpg | community | Amélie Aronson | sh-pZunoprQ | https://unsplash.com/photos/sh-pZunoprQ | Unsplash License | 2026-10-30 | d83d593d1979317d22dd22d9329935b93301260124a1310919813993398b3199 | A volunteer painting a wall, smiling |
| community/volunteer-sign-in.jpg | community | Vitaly Gariev | x2j6lj09DhM | https://unsplash.com/photos/x2j6lj09DhM | Unsplash License | 2026-10-30 | c92db9a7a9afe9b1b2d1b1a100e134e012e8997824f8267ca73e279fe78f61af | Volunteers checking a clipboard during a cleanup |
| community/forest-cleanup.jpg | community | Vitaly Gariev | 3V7uOi0XzoU | https://unsplash.com/photos/3V7uOi0XzoU | Unsplash License | 2026-10-30 | cf3ece94d6b597921a389ab18ab30a73b257b277264c570c4f834d9948b448a5 | Volunteers picking up litter in a forest |
| community/park-cleanup.jpg | community | Vitaly Gariev | U20gjfPjtuI | https://unsplash.com/photos/U20gjfPjtuI | Unsplash License | 2026-10-30 | 936283719934993529b56db5a9079b0b92d39b8b9b4ddb6b4b734b676ee76b67 | Volunteers cleaning a park with blue bags |
| community/volunteer-tent.jpg | community | Hayes | StrmusT8d9Y | https://unsplash.com/photos/StrmusT8d9Y | Unsplash License | 2026-10-30 | 701802d8376333ff8ef1671f2d232671279dcf8f87cca76b083e0dda6158ed2a | Volunteers organizing supplies under a tent |
| outdoors/misty-forest-light.jpg | outdoors | Dale Nibbe | 6mU7uCAO64I | https://unsplash.com/photos/6mU7uCAO64I | Unsplash License | 2026-10-30 | 442508258815180530c509a4210422042006e08670844d842f1c573c727b88e4 | Sun rays through a misty forest |
| outdoors/pine-trail.jpg | outdoors | Maksim Shutov | H8vhhepiiaU | https://unsplash.com/photos/H8vhhepiiaU | Unsplash License | 2026-10-30 | d34d954d93c593cd934dd34f5347db57ddf5d76d9197835f624f62b789e69977 | A dirt path through green undergrowth and pines |
| outdoors/green-woods.jpg | outdoors | Michael Krahn | 5G2G59V6IXg | https://unsplash.com/photos/5G2G59V6IXg | Unsplash License | 2026-10-30 | 03ae078e07c607df07ef07ef07ef05e705eb05e703ef03cf005f019f01df00ff | Sunlight in a green woodland |
| outdoors/shaded-path.jpg | outdoors | Tim Mossholder | 9UjEyzA6pP4 | https://unsplash.com/photos/9UjEyzA6pP4 | Unsplash License | 2026-10-30 | 147610760a4603ce114e310e196e9e3e338e82e6453e40ff6a9dc19f639d661c | A path between green trees |
| outdoors/red-earth-trail.jpg | outdoors | Grant Durr | vY62Ee_LpdQ | https://unsplash.com/photos/vY62Ee_LpdQ | Unsplash License | 2026-10-30 | 44fe44fe6ef66afc68fc68ee68ee68f660eb68e940ec40fee1f6e0ff40fe21ff | A trail through tall pines |


## The website's crops (LANDING-6)

The marketing site (stewardapp.dev) draws these photos from each photo's full Unsplash original (LANDING-8; LANDING-6 used 2x crops), served as WebP at 640, 1280, 1920 and the file's full width (`client/src/marketing/front/pics.jsx`). Each crop is of the stock file named in its row, under that file's license and credit; the check above still runs on the stock files themselves. The team portraits in `client/public/team/` are Steward's own photos, not stock.

| Crop | Stock source | Photographer | Photo ID | Source | License |
|---|---|---|---|---|---|
| `client/public/front/arttable-*.webp` | arts/art-table.jpg | Liana S | 2lAF0SmCEKM | https://unsplash.com/photos/2lAF0SmCEKM | Unsplash License |
| `client/public/front/chapel-*.webp` | faith/wooden-chapel.jpg | Debby Hudson | sgdyBq6kheQ | https://unsplash.com/photos/cathedral-interior-sgdyBq6kheQ | Unsplash License |
| `client/public/front/dawn-*.webp` | animals/horses-at-dawn.jpg | Janko Ferlič | -pP8Yy3ARaU | https://unsplash.com/photos/silhouette-of-horses-on-field-during-sunset--pP8Yy3ARaU | Unsplash License |
| `client/public/front/first-*.webp` | arts/first-painting.jpg | Mike Fox | Ym301WfcEkE | https://unsplash.com/photos/Ym301WfcEkE | Unsplash License |
| `client/public/front/glass-*.webp` | faith/stained-glass-light.jpg | Daniel McCullough | yJj-x3bBSao | https://unsplash.com/photos/stained-glass-installed-in-wall-yJj-x3bBSao | Unsplash License |
| `client/public/front/meadow-*.webp` | animals/horses-meadow-mountains.jpg | Holly Mandarich | kCpCd6oQTCw | https://unsplash.com/photos/group-of-horses-standing-on-field-kCpCd6oQTCw | Unsplash License |
| `client/public/front/outdoor-*.webp` | arts/painting-outdoors.jpg | Jade Stephens | WhVO1xKiDVw | https://unsplash.com/photos/WhVO1xKiDVw | Unsplash License |
| `client/public/front/paint-*.webp` | community/painting-together.jpg | Amélie Aronson | sh-pZunoprQ | https://unsplash.com/photos/sh-pZunoprQ | Unsplash License |
| `client/public/front/service-*.webp` | faith/sunday-service.jpg | Josh Applegate | ToKSfdmznKg | https://unsplash.com/photos/people-sitting-on-chair-in-church-ToKSfdmznKg | Unsplash License |
| `client/public/front/signin-*.webp` | community/volunteer-sign-in.jpg | Vitaly Gariev | x2j6lj09DhM | https://unsplash.com/photos/x2j6lj09DhM | Unsplash License |
| `client/public/front/sort-*.webp` | food/sorting-donations.jpg | Joel Muniz | 3k3l2brxmwQ | https://unsplash.com/photos/volunteers-sorting-canned-food-donations-3k3l2brxmwQ | Unsplash License |
| `client/public/front/swing-*.webp` | kids/rope-swing.jpg | Annie Spratt | fBrGckWLQ0Q | https://unsplash.com/photos/boy-holding-on-swing-bench-fBrGckWLQ0Q | Unsplash License |
| `client/public/front/valley-*.webp` | website only | Jamo Images | AgNRgzIVo2I | https://unsplash.com/photos/a-river-with-ice-and-snow-AgNRgzIVo2I | Unsplash License |
| `client/public/front/barn-*.webp` | website only | Bennie Bates | M95Uk7q9848 | https://unsplash.com/photos/wooden-barn-with-fence-in-golden-hour-light-M95Uk7q9848 | Unsplash License |
| `client/public/front/ridge-*.webp` | website only | Brad Barmore | pL3g7s0n3JQ | https://unsplash.com/photos/green-and-brown-grass-field-during-daytime-pL3g7s0n3JQ | Unsplash License |
| `client/public/front/fog-*.webp` | website only | Brendan Beale | YJsw2TfZ_F4 | https://unsplash.com/photos/green-trees-under-white-clouds-YJsw2TfZ_F4 | Unsplash License |

## Originals (PHOTO-1)

Home opens on one photo of each group when an org has chosen none (`shared/stockPhotos.js` HOME_STOCK). Each is kept here at 3,840 px wide in `originals/`, downloaded on 2026-12-22 from the image its own row's Photo ID serves on images.unsplash.com (the same photo, same photographer, same license: its fingerprint is within the row's limit), and every size Home draws is cut from it (`scripts/ops/photo-cuts.js`). The 1,400 px copy in its group folder stays what pages store. `tests/lib/stockPhotosCheck.js` (checkHomePhotos) refuses a Home photo under 3,840 px.

| Original | Group | Full width at the source | Bits from its row's fingerprint | Why this one |
|---|---|---|---|---|
| `originals/animals/three-horses-field.jpg` | animals | 4652 | 34 | horses-meadow-mountains (kCpCd6oQTCw), first in the group, is gone from Unsplash (404, 22 Dec) |
| `originals/kids/running-in-spring.jpg` | kids | 4928 | 9 | balloon-in-the-park's original is 3,472 px, under 3,840 |
| `originals/food/tomatoes-shared.jpg` | food | 5616 | 8 | first in its group |
| `originals/faith/sunday-service.jpg` | faith | 4000 | 14 | first in its group |
| `originals/arts/first-painting.jpg` | arts | 4256 | 5 | first in its group |
| `originals/health/nurse-on-the-ward.jpg` | health | 4800 | 8 | first in its group |
| `originals/community/painting-together.jpg` | community | 6000 | 12 | first in its group |
| `originals/outdoors/misty-forest-light.jpg` | outdoors | 4032 | 16 | first in its group |
