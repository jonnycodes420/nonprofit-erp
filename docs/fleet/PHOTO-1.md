# PHOTO-1 · For the fleet

**The rule, said once:** Home's photo shows in the first frame and is sharp within a second, on the first visit after a deploy too, at the full resolution of the screen.

Expect: Home's layout, wording, crop and shade are unchanged. In the first frame Home draws a blurred tiny copy of the photo, and the sharp one fades in over it. Steward's own photos come from the app's own address (`/photos/home/…avif`); an org's own from `/portal-assets/<id>` with no `?w=`. Animals' default photo is now three horses in a field (the meadow photo's source is gone), and Kids' is a child jumping off a rock (the balloon photo's original is under 3,840 px).

- **PHOTO-1-F1** · Right after a deploy, open Home in a fresh browser. No plain grey at any point.
- **PHOTO-1-F2** · Open Home a second time. The sharp photo is there with the greeting.
- **PHOTO-1-F3** · Upload a large photo and choose it. Reload Home: it's sharp, and just as fast.
- **PHOTO-1-F4** · Home for an org with no chosen photo looks sharp on a big screen.
