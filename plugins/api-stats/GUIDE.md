# Model calls guide

See how often models are called, success rates, timings and the token usage they return. Open a single call to see its parameters, the actual request and the response, so you can find out why a generation failed or which parameters were wrong.

## Getting started

1. Turn on "Model calls" in the plugin list.
2. Open the "Model calls" tab under "Settings → Plugins → Model calls". For a sidebar shortcut, turn on "Show model calls in the sidebar" in "Statistics settings" (off by default).
3. Generate content or chat with a model; new calls show up in the statistics automatically.

Calls made before the plugin was turned on aren't recorded. Turning the plugin off stops recording and keeps existing records.

## Settings

Change them in the settings tab under "Settings → Plugins → Model calls", then click "Save settings".

- **Show model calls in the sidebar**: off by default. When on, a "Model calls" shortcut appears in the sidebar.
- **Default period**: today, the last 7 days, the last 30 days or all time; used the next time you open the statistics. The default is the last 30 days.
- **Record new calls**: turn it off to pause recording and keep existing records; calls already in progress still record their final result. Turn it back on to record new calls again.
- **Record requests and responses**: on by default. Saves prompts, message text, tool names and a summary of the returned text, plus the actual request sent to the model service for image, audio and video calls, to help with troubleshooting. When off, new calls keep only the model, type, duration and tokens.

Settings belong to this plugin and are saved in the current browser or local workspace; they survive refreshing, reloading and turning the plugin off.

## Filtering and viewing

Filter by period, call type, channel, model and result. Switch to "By day" to see daily changes and click a date for that day's calls; "By model" compares call counts and timings across models.

In "Calls", click "View" to see the call's parameters (prompt, messages, tool name, number of assets, settings), the actual request and a summary of the response (text, task status, error code). The actual request is the address, headers and body the call script finally sent to the model service, along with the status and content the service returned. It's recorded for image, audio and video calls only, not for text and chat. Failed calls show an error message and code: the model service's own explanation when it returned one, otherwise a fixed message from the app; addresses and keys are never shown.

"Export filtered calls" downloads every matching call, regardless of the current page. "Clear calls" asks for confirmation and deletes only the call records, not the plugin settings.

## Reading the numbers

- **Success rate**: successful calls divided by successful plus failed calls. Cancelled, in-progress and "Result unknown" calls aren't counted.
- **Average duration**: counts only successful and failed calls. P95 means at least 95% of those calls took no longer than this.
- **Token usage**: adds up only the usage the model actually returned; "—" means none was returned. Costs aren't estimated.
- **Video calls**: one video generation is one row. It shows "In progress" after it's submitted and becomes successful or failed once the final result arrives; the duration runs from submission to result. The actual request includes the submission and the last status check. Intermediate "still generating" checks aren't recorded separately.
- **Chat calls**: one conversation can call the model several times; each call is counted, and conversation summaries are listed separately.

The statistics don't include calls made by external agents themselves, and don't record every repeated request inside a generation. Calls without a result when the page was refreshed or the plugin was turned off show "Result unknown" and aren't retried automatically.

## Where data is kept

The web version keeps records in the current browser; the local workbench keeps them in the current workspace. With "Record requests and responses" on, prompts, message text and response summaries are saved (up to 8,000 characters each and the latest 12 messages). Image, audio and video calls also save the actual request, including the service address and headers, with keys masked; images and other files are recorded only by type and size. Turning the setting off stops saving content in new records; existing records are kept.

Records are never uploaded or cleaned up automatically.
