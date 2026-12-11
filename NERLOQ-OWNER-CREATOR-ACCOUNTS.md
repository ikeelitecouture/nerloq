# NERLOQ owner-managed creator accounts

The five starter profiles are created through the authenticated owner's private workspace. They are public creator profiles, not separate login identities. Their internal credentials are random and are never shown to users. Only the owner identity configured by `NERLOQ_OWNER_EMAIL` can list or create these profiles.

Add this variable to the API service environment (local project-root `.env` for local development and the API host's environment for production):

```env
NERLOQ_OWNER_EMAIL=the-exact-email-used-by-your-primary-nerloq-account@gmail.com
```

Do not add this value to frontend environment variables or commit a real email to source control. Restart the API after setting it. Sign in with the primary owner account, open Creator Studio, and choose **Create my five accounts**. The operation is safe to retry; already-created profiles are not duplicated.

The five channels are `@nerloqdrama`, `@nerloqcartoons`, `@nerloqofficial`, `@nerloqsciencefacts`, and `@nerloqpulse`. In the video editor, the owner can choose which profile publishes a video. Managed profiles cannot authenticate independently and are not available to other owners.
