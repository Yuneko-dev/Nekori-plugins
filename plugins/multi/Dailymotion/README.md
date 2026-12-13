# Dailymotion playback setup

Create a web player in [Dailymotion Studio](https://studio.dailymotion.com/) and
enter its alphanumeric **Player ID** in the Nekori source settings. Use the
public player ID, not an API key or the full player URL. An empty or malformed
ID returns a checkpoint with a link to Dailymotion. After saving a valid ID,
retry the chapter to load the embedded player. Availability depends on the
video's embed permissions. Android cannot download iframe chapters.

**Video language** applies to Popular, Latest, and search. Vietnamese is the
default; select another language or **All languages** to change it. The
**Thể loại** category filter is separate from this setting.
