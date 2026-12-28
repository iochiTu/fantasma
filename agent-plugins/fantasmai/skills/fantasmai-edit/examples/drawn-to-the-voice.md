# Example: "An animated clip that explains how a lock works, with a voice."

Everything here is drawn with code, so the voice comes first: it says how long the scene is and when each thing appears. One scene shown; a film has one line and one clip for each.

The voice costs a few credits (`estimate_cost` says how many), so give the price with the script, once. Without an account, use the user's own recording.

```json generate_speech
{ "text": "Turn the key, and five little pins line up.", "voice": "calm-woman", "language": "en" }
```
```json transcribe_media
{ "media": "a_line1", "language": "en" }
```
```json read_transcript
{ "transcript": "m_words1", "words": true }
```

> { "text": "Turn the key, and 5 little pins line up.", "words": [["Turn", 0.08, 0.31], ["the", 0.31, 0.42], ["key,", 0.42, 0.83], ["and", 1.02, 1.14], ["5", 1.14, 1.5], ["little", 1.5, 1.78], ["pins", 1.78, 2.2], ["line", 2.2, 2.46], ["up.", 2.46, 2.8]] }

The voice is 2.9 s long, so the scene is 3.2 s. The key turns on "Turn", the pins come on "five" and stand level on "up". Those times go into the page as constants, each 0.15 s early:

```json preview_code_clip
{ "html": "<!doctype html><style>html,body{margin:0;background:#f4ead8}svg{display:block;width:100vw;height:100vh}</style><svg viewBox='0 0 1080 1920'><rect x='190' y='700' width='700' height='420' rx='60' fill='#c9973f'/><g id='pins' fill='#5b4a2e'></g><g id='key'><rect x='-60' y='1010' width='700' height='46' rx='20' fill='#7d8794'/><circle cx='-90' cy='1033' r='110' fill='none' stroke='#7d8794' stroke-width='44'/></g></svg><script>const SAID={turn:0.08,five:1.14,up:2.46},EARLY=0.15,ease=x=>{x=Math.min(1,Math.max(0,x));return x*x*(3-2*x)},after=(t,s,d)=>ease((t-s+EARLY)/d);const pins=document.getElementById('pins');for(let i=0;i<5;i++)pins.innerHTML+='<rect x='+(290+i*110)+' width=56 height=190 rx=26 />';const draw=()=>{const t=performance.now()/1000;document.getElementById('key').setAttribute('transform','translate('+(300*after(t,SAID.turn,0.8)-260)+' 0)');[...pins.children].forEach((pin,i)=>{const shown=after(t,SAID.five+i*0.09,0.25),level=after(t,SAID.up,0.3);pin.setAttribute('opacity',shown);pin.setAttribute('y',780+(1-level)*[60,-30,40,-50,20][i]+4*Math.sin(t*3+i))});requestAnimationFrame(draw)};draw()</script>", "aspectRatio": "9:16", "times": [0.1, 1.2, 1.7, 2.8] }
```

The times are the words', not even steps. Is each thing there when it is said, and is the lowest quarter free for captions? Then the same page as a clip. From here on, `file` saves sending it twice.

```json render_code_clip
{ "file": "/Users/me/lock/scene1.html", "aspectRatio": "9:16", "durationSec": 3.2, "name": "Lock 1" }
```
```json render_local_video
{ "title": "How a lock works", "hasAiMedia": true, "clips": [ { "media": "m_lock1", "voice": "a_line1" } ],
  "captions": [ { "text": "TURN THE KEY,", "startSec": 0.08, "endSec": 1.02 }, { "text": "AND FIVE LITTLE PINS", "startSec": 1.02, "endSec": 2.2 }, { "text": "LINE UP.", "startSec": 2.2, "endSec": 3.1 } ],
  "captionStyle": { "position": "bottom", "size": "large", "animation": "pop" } }
```

`hasAiMedia` is true because of the AI voice. Scene 2's captions start after scene 1's 3.2 s.
