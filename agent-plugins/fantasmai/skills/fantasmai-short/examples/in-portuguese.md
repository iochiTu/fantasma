# Example: "The flamingo video in Portuguese, please."

```json get_video
{}
```
```json get_video
{ "id": "pv_1", "script": true }
```

Translate every line so that it takes about as long to say. Not word by word: it should sound as if it had been written in that language.

```json change_video
{ "id": "pv_1", "copyInLanguage": "pt-BR", "title": "Eles não nascem rosa",
  "shots": [
    { "shot": 1, "voiceover": "Flamingo não nasce rosa." },
    { "shot": 2, "voiceover": "Ele nasce cinza, cor de poeira." },
    { "shot": 3, "voiceover": "Aí ele come. Milhares destes, todo santo dia." },
    { "shot": 4, "voiceover": "A cor do camarão vai para as penas." },
    { "shot": 5, "voiceover": "Muda o cardápio, e ele desbota de novo." },
    { "shot": 6, "voiceover": "E você, que cor teria, se fosse o que você come?" } ] }
```

The answer is a new video (`pv_2`) that has the same pictures; the first one stays. Only the voices and joining it cost, about 12 credits. Nobody named a budget, but the amount is small and the request clear: say it in the one question, or start if they already said "go ahead".

```json start_video
{ "id": "pv_2", "maxCredits": 15 }
```
```json get_video
{ "id": "pv_2", "waitSeconds": 50 }
```

Two languages: plan both copies first, and ask once with the sum of both. Give the title, caption and hashtags in the video's language.
