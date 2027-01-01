import assert from "node:assert/strict";
import { test } from "node:test";
import { splitScript } from "../src/index.ts";

/**
 * Answers in the shapes chat assistants give when asked for a title and numbered shots with Picture and Says: written for this test after
 * such answers, two for each language, with the chat's own words around them.
 */
const ANSWERS: { name: string; text: string; title: string; shots: [string, string][] }[] = [
    {
        name: "English, labels in bold and slanted", title: "Smoke and Honey", text: `Here's a 24-second script for your perfume ad:

**Title: Smoke and Honey**

**Shot 1 (0:00–0:06)**
*Picture:* A glass bottle on a windowsill at dusk, orange blossoms beside it.
*Says:* "Some evenings ask you to slow down."

**Shot 2 (0:06–0:12)**
*Picture:* Hands pouring a small batch through a funnel.
*Says:* "We make it in small batches, by hand."

---

**Shot 3 (0:12–0:18)**
*Picture:* The bottle in warm lamplight.
*On-screen text:* $38
*Says:* "Thirty-eight dollars. For slow evenings."

Would you like me to make it shorter or more playful?`,
        shots: [["A glass bottle on a windowsill at dusk, orange blossoms beside it.", "Some evenings ask you to slow down."], ["Hands pouring a small batch through a funnel.", "We make it in small batches, by hand."], ["The bottle in warm lamplight.", "Thirty-eight dollars. For slow evenings."]],
    },
    {
        name: "English, a table", title: "Why cats nap", text: `# Why cats nap

| Shot | Time | Picture | Says |
|---|---|---|---|
| 1 | 0–4s | A tabby asleep in a sunbeam | Your cat sleeps sixteen hours a day. |
| 2 | 4–8s | The same cat pouncing at dawn | It is saving itself for the hunt. |

Let me know if you'd like a different hook!`,
        shots: [["A tabby asleep in a sunbeam", "Your cat sleeps sixteen hours a day."], ["The same cat pouncing at dawn", "It is saving itself for the hunt."]],
    },
    {
        name: "Spanish, headings", title: "El café de la abuela", text: `¡Claro! Aquí tienes el guion:

### Título: El café de la abuela

#### Toma 1
- **Imagen:** Una cafetera vieja sobre el fuego.
- **Voz en off:** «Mi abuela nunca midió el café.»

#### Toma 2
- **Imagen:** Dos tazas humeantes junto a la ventana.
- **Voz en off:** «Decía que se mide con los ojos.»

¿Quieres que lo adapte a otro tono?`,
        shots: [["Una cafetera vieja sobre el fuego.", "Mi abuela nunca midió el café."], ["Dos tazas humeantes junto a la ventana.", "Decía que se mide con los ojos."]],
    },
    {
        name: "Spanish, on one line", title: "Tres trucos", text: `Título: Tres trucos

Toma 1: Imagen: un armario desordenado. Dice: Empieza por un solo cajón.
Toma 2: Imagen: ropa doblada en vertical. Dice: Guárdalo todo de pie.`,
        shots: [["un armario desordenado.", "Empieza por un solo cajón."], ["ropa doblada en vertical.", "Guárdalo todo de pie."]],
    },
    {
        name: "Japanese, brackets", title: "夜の珈琲", text: `以下が台本です。

**タイトル：夜の珈琲**

**ショット1（0〜4秒）**
映像：雨の窓辺に置かれた一杯の珈琲。
ナレーション：「眠れない夜は、無理に眠らなくていい。」

**ショット2（4〜8秒）**
映像：湯気の向こうにぼやける街の灯り。
ナレーション：「あたたかい一杯が、待っています。」

ご希望に合わせて調整できます。`,
        shots: [["雨の窓辺に置かれた一杯の珈琲。", "眠れない夜は、無理に眠らなくていい。"], ["湯気の向こうにぼやける街の灯り。", "あたたかい一杯が、待っています。"]],
    },
    {
        name: "Japanese, a table copied with tabs", title: "", text: `カット	映像	セリフ	音楽
1	駅のホームに立つ少女	今日で、この町ともお別れ。	静かなピアノ
2	走り出す電車	でも、忘れない。	盛り上がる`,
        shots: [["駅のホームに立つ少女", "今日で、この町ともお別れ。"], ["走り出す電車", "でも、忘れない。"]],
    },
    {
        name: "Portuguese, words under their labels", title: "Pão de queijo", text: `Aqui está o roteiro!

**Título:** Pão de queijo

**Cena 1**
**Imagem:**
Massa sendo enrolada à mão.
**Locução:**
"Só quatro ingredientes."

**Cena 2**
**Imagem:**
Bandeja saindo do forno, vapor subindo.
**Locução:**
"E a cozinha inteira cheira a domingo."

Se quiser, posso criar uma versão mais curta.`,
        shots: [["Massa sendo enrolada à mão.", "Só quatro ingredientes."], ["Bandeja saindo do forno, vapor subindo.", "E a cozinha inteira cheira a domingo."]],
    },
    {
        name: "Portuguese, numbered", title: "", text: `1. **Imagem:** Um cachorro na porta com a coleira na boca.
   **Diz:** Ele sabe que horas são.
2. **Imagem:** Os dois correndo na praia.
   **Diz:** E você, sabe?`,
        shots: [["Um cachorro na porta com a coleira na boca.", "Ele sabe que horas são."], ["Os dois correndo na praia.", "E você, sabe?"]],
    },
    {
        name: "Chinese, headings", title: "城市的清晨", text: `好的，这是为你写的脚本：

**标题：城市的清晨**

**镜头一：**
画面：空无一人的街道，路灯刚刚熄灭。
旁白：“城市还没醒。”

**镜头二：**
画面：早餐店冒着热气。
旁白：“但有人已经为你准备好了早餐。”
音乐：轻柔的钢琴

需要我再写一个更幽默的版本吗？`,
        shots: [["空无一人的街道，路灯刚刚熄灭。", "城市还没醒。"], ["早餐店冒着热气。", "但有人已经为你准备好了早餐。"]],
    },
    {
        name: "Chinese, counted shots", title: "", text: `第1个镜头（0-3秒）
画面内容：一只橘猫趴在键盘上。
台词：老板，我今天不想上班。
第2个镜头（3-6秒）
画面内容：猫按下了发送键。
台词：邮件已经发出去了。`,
        shots: [["一只橘猫趴在键盘上。", "老板，我今天不想上班。"], ["猫按下了发送键。", "邮件已经发出去了。"]],
    },
];

for (const { name, text, title, shots } of ANSWERS) test(`a chat's answer becomes its shots: ${name}`, () => {
    const script = splitScript(text);
    assert.deepEqual(script.shots.map(({ prompt, caption }) => [prompt, caption]), shots);
    assert.equal(script.title, title);
});

test("a long line stays whole where there is room for it", () => {
    const line = "Most people reach for their phone first, and that is a mistake, because the first light of the day is what sets the clock inside you.";
    assert.ok(splitScript(line).shots.length > 1);
    assert.deepEqual(splitScript(line, { room: 220 }).shots.map(({ caption }) => caption), [line]);
});

test("a text without anything to say has no shots", () => {
    assert.deepEqual(splitScript("  \n\n ").shots, []);
    assert.deepEqual(splitScript("Shot 1\nMusic: a slow piano").shots, []);
});
