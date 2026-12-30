# MAIN-FIX-WHOLE-THREAD

`smoke-walk@controls` went red once on PR 1157: Home's "12 are coming up · Show them" named 12 and
showed 4 new people. It passed on its retry.

Behind it was a fault on Home. "Show them" reads the whole Thread, but every other read of the Thread
asks for the morning's twelve. So with the whole list open, a task or a note changing anywhere, or
Done on a row, put the list back to twelve. A read of twelve already on its way when the list was
opened did the same when its answer came last, which is the likeliest cause of the red. That run
kept no record of which answer came last, so this part is not proven.

While the list is open, every read now asks for the whole list, and a late read of twelve is not
drawn over it. `flows2` section 1 checks both: 12 of 13 each time before, 13 after.
