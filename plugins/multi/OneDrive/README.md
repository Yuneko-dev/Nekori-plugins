# OneDrive for Nekori V3

This [source](index.ts) lists videos in the signed-in user's Microsoft Graph
`/me/drive`. Use the built-in public client ID unless your account or organization
requires another app registration.

## Connect your drive

1. In Nekori's OneDrive settings, leave **Microsoft Entra application client ID**
   unchanged and **Logout and clear Microsoft tokens** off.
2. Leave **OneDrive folder path** empty for the root, or enter a path relative
   to **My files**, such as `Videos` or `Anime/Season 1`. Use forward slashes.
   Do not enter a share link, `onedrive:` URI or local Windows path.
3. Open the source's Popular list. For first use, follow the Microsoft sign-in
   prompt you initiated. Use the verification page it shows, normally
   <https://microsoft.com/devicelogin>, and select the account owning the files.
   Review the delegated permissions before consenting.
4. Return to Nekori and retry the listing. The source checks authorization on
   retry and saves the result in plugin storage. If the code expired, start a
   new sign-in. Keep codes, private paths and download links out of reports.

## What appears

For **OneDrive folder path** `Videos`, this example yields two works:

```text
Videos/
  Trailer.mp4
  Series/
    cover.jpg
    Episode 1.mp4
    Season 2/
      Episode 2.mkv
```

- `Trailer` is a single-video work. `Series` includes both episodes as chapters;
  subfolders are read recursively. Search matches the displayed work titles,
  not every episode in the drive.
- The listing accepts `.mp4`, `.mkv` and `.ts` case-insensitively. Titles omit
  the extension. Whether playback works depends on the media and device.
- A folder uses the first matching `cover.png`, `cover.jpg`, `cover.jpeg` or
  `cover.webp` returned by Graph, without extension priority. If no cover file
  exists, the plugin tries the first video directly inside that folder for a
  thumbnail. Direct videos use their own thumbnails. Artwork may be absent.

## Change accounts or troubleshoot

For a missing folder, check the account, exact path and file types before
retrying. To disconnect or switch accounts, enable **Logout and clear Microsoft
tokens**. This clears the plugin's saved authorization and pending device code.
**Turn the switch back off** before signing in again. Clearing local data does
not revoke Microsoft account consent.

The default endpoints target the user's own drive. A path here does not select
a different SharePoint library or shared drive. Organization policies may
restrict public clients or require administrator consent.

## Optional Microsoft Entra registration

If the default application is unavailable, register your own public client:

1. In the [Microsoft Entra admin center](https://entra.microsoft.com/), open
   **App registrations → New registration** and choose a name such as
   `Nekori OneDrive`. For both business and personal drives select **Accounts
   in any organizational directory and personal Microsoft accounts**. The
   device-code flow needs no redirect URI.
2. Under **Authentication**, enable **Allow public client flows** and save.
   If Microsoft reports `AADSTS70002`, verify the client type and this setting.
3. Under **API permissions**, add Microsoft Graph **delegated** permissions
   `Files.Read`, `User.Read` and `offline_access`. Follow your organization's
   consent policy.
4. Copy the registration's **Application (client) ID** into the source setting.
   No client secret is needed. If already connected, disconnect first, turn
   logout off, then follow [Connect your drive](#connect-your-drive).
