# MAIN-FIX-ATLAS-WAITS · Staging's Atlas check waits for its questions, and never calls an unjudged run wrong

29 December. Three versions were walked on staging between 10:28 and 10:50 AM ET. Each walk asks Atlas 81 questions as the
same account, and a person may ask 120 in Atlas and 60 in Ask an hour, so the fourth, dd368d8b, was refused its first question.
Its `staging/atlas` was a failure that read like a wrong answer, and nothing judged it afterwards.

- **It waits.** Out of questions, the check waits until the hour turns and asks all of them again, for up to 90 minutes. The
  limit on questions is the same for the walk account as for a person.
- **Four words, not two.** `success` and `failure` mean the answers were judged. `pending` is not judged yet, `error` is not
  judged. The Ship card says "not judged yet", "not judged" and "wrong answer".
- **Its own job.** Ship is off while the `staging-walk` job runs, so waiting inside it would have kept Ship off for an hour.
- **Only its own commit.** The check asks whatever staging serves. It now looks at `/health` before and after, and answers from
  another commit are never written on this one. A version staging has left spends no questions.
