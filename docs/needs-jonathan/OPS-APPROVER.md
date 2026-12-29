## OPS-APPROVER · What waits on Jonathan (2026-12-22)

- **Let your own /ops account press Approve and Decline.** Run this in `~/nonprofit-erp` with the email you sign in to /ops with, once Ship has moved prod to this build. Railway restarts the service itself: `railway variables --environment production --service 799fdd60-1918-499c-84da-fd572d8abdef --set "OPS_APPROVER_EMAIL=<the email you sign in to /ops with>"`. Leave `FOUNDER_EMAIL` as it is (it is also the sending address). Until this is set, only `FOUNDER_EMAIL`'s account can approve.
