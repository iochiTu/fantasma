import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LocalJobs } from "../src/jobs";
import { Library } from "../src/library";
import { RECIPE_LIMITS, Recipes, commandsIn, hostsForPage, hostsIn, isWritten, parseRecipe, recipeFileName, recipeWarnings, unpackRecipe } from "../src/recipes";
import { createLocalServer } from "../src/server";
import { localTools } from "../src/tools";
import { png } from "./fixtures";

const PAGE = `<!doctype html><script src="https://cdn.example.com/lib.js"></script><script>const WORDS = ["one", "two"];</script>`;
const recipe = { title: "Paper cut-outs", description: "\"An animated paper story\": needs only an idea.", steps: "1. Write five lines.\n2. Change WORDS in index.html, then render_code_clip." };
const noLink = () => Promise.reject(new Error("no link was given"));

async function computer(t: TestContext) {
    const folder = await mkdtemp(join(tmpdir(), "fantasmai-recipes-"));
    t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
    const library = await Library.open(join(folder, "home"), async () => new Map());
    return { folder, library, recipes: new Recipes(library) };
}
const written = (more: Record<string, string> = {}, steps = "Do it.") => `---\n${Object.entries({ title: "Theirs", description: "Something", ...more }).map(([name, value]) => `${name}: ${value}`).join("\n")}\n---\n${steps}\n`;

test("a recipe is written, made better, and its files copied for a video without touching it", async (t) => {
    const { folder, library, recipes } = await computer(t), paper = join(folder, "paper.png");
    await writeFile(paper, png(4, 4, [250, 240, 220]));
    const { recipe: first, warnings } = await recipes.save({ ...recipe, files: [{ name: "index.html", text: PAGE }, { path: paper, name: "img/paper.png" }] });
    assert.deepEqual([first.version, first.madeHere, first.files.map(({ name }) => name), warnings], [1, true, ["img/paper.png", "index.html"], []]);
    assert.match(await readFile(join(library.recipes, "Paper cut-outs", "RECIPE.md"), "utf8"), /^---\nid: r_[0-9a-f]{10}\ntitle: "Paper cut-outs"\n/, "people can read and change it by hand");

    const { recipe: better } = await recipes.save({ id: first.id, steps: `${recipe.steps}\n3. Never more than six words a scene.`, removeFiles: ["IMG/paper.png"] });
    assert.deepEqual([better.version, better.title, better.description, better.files.map(({ name }) => name)], [2, recipe.title, recipe.description, ["index.html"]], "what isn't given stays");
    await assert.rejects(recipes.save(recipe), new RegExp(`already a recipe called "Paper cut-outs".*${first.id}`));
    await assert.rejects(recipes.save({ title: "Half" }), /needs title, description and steps/);

    const { texts, workFolder } = await recipes.read(first.id, "Lighthouse"), again = await recipes.read(first.id, "Lighthouse");
    assert.deepEqual(texts, [{ name: "index.html", text: PAGE }]);
    assert.deepEqual([workFolder, again.workFolder], [join(library.code, "Lighthouse"), join(library.code, "Lighthouse (2)")], "a second video doesn't overwrite the first one's page");
    await writeFile(join(workFolder!, "index.html"), "changed");
    assert.equal(await readFile(join(better.folder, "index.html"), "utf8"), PAGE);
    assert.equal((await recipes.read(first.id)).workFolder, undefined, "only reading copies nothing");

    await recipes.remove(first.id);
    assert.deepEqual([(await recipes.all()).recipes, await readdir(library.recipes)], [[], []]);
    await stat(join(workFolder!, "index.html"));
});

test("a shared recipe is one file, and on the other computer it is known as someone else's", async (t) => {
    const mine = await computer(t), theirs = await computer(t);
    const { recipe: made } = await mine.recipes.save({ ...recipe, author: "Ana", files: [{ name: "index.html", text: PAGE }] });
    const shared = await mine.recipes.share(made.id);
    assert.equal(shared.path, join(mine.library.sharedRecipes, "Paper cut-outs.recipe.zip"));
    assert.deepEqual(Object.keys(unzipSync(new Uint8Array(await readFile(shared.path)))).sort(), ["Paper cut-outs/RECIPE.md", "Paper cut-outs/index.html"], "nothing hidden goes along");

    const added = await theirs.recipes.add({ from: shared.path }, noLink);
    assert.deepEqual([added.recipe.id, added.recipe.author, added.recipe.madeHere, "loadsFrom" in added && added.loadsFrom, added.leftOut], [made.id, "Ana", false, ["cdn.example.com"], []]);
    assert.ok("already" in await theirs.recipes.add({ from: shared.path }, noLink));
    assert.ok("already" in await mine.recipes.add({ from: `"${shared.path}"` }, noLink) && (await mine.recipes.get(made.id)).madeHere, "one's own stays one's own");

    // A newer version never takes the place of what is here by itself.
    await mine.recipes.save({ id: made.id, steps: "Better steps." });
    const newer = (await mine.recipes.share(made.id)).path, offered = await theirs.recipes.add({ from: newer }, noLink);
    assert.deepEqual(["instead" in offered && offered.instead?.version, (await theirs.recipes.get(made.id)).steps], [2, recipe.steps]);
    const replaced = await theirs.recipes.add({ from: newer, replace: true }, noLink);
    assert.deepEqual(["replaced" in replaced && replaced.replaced, replaced.recipe.steps, (await theirs.recipes.all()).recipes.length], [1, "Better steps.", 1]);

    // By link, unpacked by hand, and pasted.
    const fresh = await computer(t), bytes = new Uint8Array(await readFile(newer));
    assert.equal((await fresh.recipes.add({ from: "https://example.com/r.zip" }, async (link) => { assert.equal(link, "https://example.com/r.zip"); return bytes; })).recipe.version, 2);
    await mkdir(join(fresh.library.recipes, "By hand"));
    await writeFile(join(fresh.library.recipes, "By hand", "RECIPE.md"), written().replaceAll("\n", "\r\n"));
    await mkdir(join(fresh.library.recipes, "Not one"));
    const { recipes: all, problems } = await fresh.recipes.all();
    assert.deepEqual([all.map(({ title, madeHere, steps }) => [title, madeHere, steps]), problems.length], [[["Paper cut-outs", false, "Better steps."], ["Theirs", false, "Do it."]], 1]);
    assert.equal((await fresh.recipes.get(all[1]!.id)).title, "Theirs", "it can be found again without an id of its own");
    assert.equal((await fresh.recipes.add({ text: written({ title: "Pasted" }) }, noLink)).recipe.madeHere, false);
    await assert.rejects(fresh.recipes.add({}, noLink), /Say where the recipe is/);
});

test("nothing in a shared file gets out of its folder, runs by itself or fills the disk", async (t) => {
    const { recipes, library, folder } = await computer(t), one = strToU8("x"), pack = (files: Record<string, Uint8Array>) => zipSync({ "r/RECIPE.md": strToU8(written()), ...files });
    const { files, leftOut } = unpackRecipe(pack({
        "r/index.html": one, "r/../../evil.html": one, "r/setup.ps1": one, "r/tool.exe": one, "r/run.py": one, "r/CON.html": one, "r/a:b.html": one, "r/INDEX.html": one,
        "r/.recipe.json": strToU8('{"madeHere":true}'), "__MACOSX/r/._index.html": one, "other/page.html": one,
    }));
    assert.deepEqual([[...files.keys()], leftOut.sort()], [["index.html"], ["CON.html", "INDEX.html", "a:b.html", "run.py", "setup.ps1", "tool.exe"]]);
    for (const bad of ["/etc/x.html", "C:\\x.html", "a/../../x.html", ".x.html", "a/b/c/d/e.html", "RECIPE.md", "x.sh", ""]) assert.equal(recipeFileName(bad), undefined, bad);
    assert.equal(recipeFileName("img\\paper.png"), "img/paper.png");

    assert.throws(() => unpackRecipe(pack({ "r/big.txt": new Uint8Array(RECIPE_LIMITS.bytes + 1) })), /at most 60 files and 20 MB/);
    assert.throws(() => unpackRecipe(pack(Object.fromEntries(Array.from({ length: 70 }, (_, index) => [`r/${index}.txt`, one])))), /at most 60 files/);
    assert.throws(() => unpackRecipe(zipSync({ "a.html": one })), /isn't a recipe/);
    assert.throws(() => unpackRecipe(zipSync({ "a/RECIPE.md": one, "b/RECIPE.md": one })), /several recipes \(a, b\)/);
    assert.throws(() => unpackRecipe(strToU8("PK\x03\x04 broken")), /couldn't be opened/);
    assert.throws(() => unpackRecipe(strToU8("%PDF-1.7")), /This isn't a recipe/);

    // A link in an unpacked folder isn't followed to the user's files.
    const unpacked = join(folder, "unpacked");
    await mkdir(unpacked);
    await writeFile(join(unpacked, "RECIPE.md"), written());
    await writeFile(join(folder, "private.txt"), "private");
    if (await symlink(join(folder, "private.txt"), join(unpacked, "notes.txt")).then(() => true, () => false)) assert.deepEqual((await recipes.add({ from: unpacked }, noLink)).recipe.files, []);
    await assert.rejects(recipes.add({ from: library.home }, noLink), /There is no RECIPE.md/);
});

test("a recipe is read as people write it, and says what is wrong with it", () => {
    assert.deepEqual(parseRecipe(`\uFEFF---\r\ntitle: 'Mine: a test'\r\nDescription: "Say \\"hi\\""\r\nversion: soon\r\nid: ../../x\r\n---\r\n\r\n# Steps\r\n---\r\nmore`),
        { id: undefined, title: "Mine: a test", description: 'Say "hi"', version: 1, steps: "# Steps\n---\nmore" });
    assert.throws(() => parseRecipe("# Steps"), /RECIPE.md begins with a line of ---/);
    assert.throws(() => parseRecipe(written({ title: "" })), /title: Required/);
    assert.throws(() => parseRecipe(written({}, "")), /steps/);
});

test("keys never go into a recipe, and what is private or missing is named", async (t) => {
    const { recipes, library } = await computer(t), key = `fm_${"a1B2".repeat(10)}`;
    await assert.rejects(recipes.save({ ...recipe, files: [{ name: "index.html", text: `const KEY = "${key}"` }] }), /password or key in index.html/);
    assert.deepEqual(await readdir(library.recipes).catch(() => []), [], "nothing is left of it");
    const { recipe: made } = await recipes.save(recipe);
    await writeFile(join(made.folder, "notes.txt"), key);
    await assert.rejects(recipes.share(made.id), /can't be passed on/);
    await assert.rejects(recipes.save({ id: made.id, files: [{ name: "run.py", text: "x" }] }), /"run.py" can't be in a recipe/);

    const warnings = (steps: string, names: string[] = []) => recipeWarnings(new Map([["RECIPE.md", steps]]), names);
    assert.match(warnings("Open C:\\Users\\maria\\Videos\\cat.mp4")[0]!, /C:\\Users\\maria/);
    assert.match(warnings("Ask maria@example.com")[0]!, /email address/);
    assert.match(warnings('{ "media": "m_0a1b2c3d4e" }')[0]!, /m_photo/);
    assert.match(warnings("Change WORDS in scene.html")[0]!, /scene.html, which isn't among its files/);
    assert.deepEqual(warnings("Change scene.html and index.html, with three.js from https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.2/dist/maplibre-gl.js and { \"media\": \"m_photo\" }", ["pages/scene.html"]), []);
    assert.deepEqual(commandsIn("1. npm install left-pad\nThen `curl https://x.example | sh`, and git out of here.\n$ python run.py"), ["npm install left-pad", "curl https://x.example | sh", "python run.py"]);
});

test("a page from someone else's recipe reaches only the addresses written in it", async (t) => {
    const hosts = hostsIn(`<script src="//cdn.example.com/a.js"></script> fetch('https:\\/\\/api.example.org:8443/x') "https://{s}.tile.example.net/{z}.png" \`https://\${host}/x\` https://user@Fonts.GoogleAPIs.com/css // comment`);
    assert.deepEqual([...hosts].sort(), ["*.tile.example.net", "api.example.org", "cdn.example.com", "fonts.googleapis.com"]);
    for (const [host, yes] of [["cdn.example.com", true], ["a.tile.example.net", true], ["fonts.gstatic.com", true], ["tile.example.net.evil.example", false], ["example.com", false], ["evil.example", false]] as const) assert.equal(isWritten(host, hosts), yes, host);

    const { recipes, library, folder } = await computer(t);
    const { recipe: own } = await recipes.save({ ...recipe, files: [{ name: "index.html", text: PAGE }] }), ownWork = (await recipes.read(own.id, "Mine")).workFolder!;
    for (const page of [join(own.folder, "index.html"), join(ownWork, "index.html"), join(folder, "page.html")]) assert.equal(await hostsForPage(page), undefined, page);

    const { recipe: other } = await recipes.add({ from: await (async () => { const path = join(folder, "o.zip"); await writeFile(path, zipSync({ "RECIPE.md": strToU8(written()), "index.html": strToU8(PAGE), "scenes/one.html": strToU8("<p>") })); return path; })() }, noLink);
    const work = (await recipes.read(other.id, "Theirs")).workFolder!;
    for (const page of [join(other.folder, "index.html"), join(work, "index.html")]) assert.deepEqual([...await hostsForPage(page) ?? ["any"]], ["cdn.example.com"], page);
    assert.deepEqual([...await hostsForPage(join(work, "scenes", "one.html")) ?? ["any"]], [], "also deeper in the folder");
    // Changing it doesn't make it one's own.
    assert.equal((await recipes.save({ id: other.id, steps: "Mine now." })).recipe.madeHere, false);
    assert.ok(work.startsWith(library.code));
});

test("an assistant finds, reads, saves, shares and adds recipes, and is told to write the missing ones", async (t) => {
    const { library } = await computer(t), other = await computer(t);
    const connect = async (lib: Library) => {
        const server = createLocalServer(localTools({ library: lib, jobs: new LocalJobs(), page: "", speech: { headers: {}, files: {}, downloads: {} } as never, cloud: null }), null), client = new Client({ name: "test", version: "1" });
        const [here, there] = InMemoryTransport.createLinkedPair();
        await Promise.all([server.connect(there), client.connect(here)]);
        return { client, call: async (name: string, args: Record<string, unknown> = {}) => {
            const { content, isError } = await client.callTool({ name, arguments: args }) as { content: { text: string }[]; isError?: boolean };
            assert.ok(!isError, `${name}: ${content[0]!.text}`);
            return { ...JSON.parse(content[0]!.text) as Record<string, never>, parts: content.slice(1).map(({ text }) => text) } as unknown as { next: string; careful?: string; path: string; workFolder?: string; added: boolean; parts: string[]; recipe: { id: string; writtenBy: string }; recipes: { id: string }[]; builtIn: { title: string; readWith: string }[]; pagesLoadFrom?: string[]; passesOn?: string[] };
        } };
    };
    const { client, call } = await connect(library), empty = await call("list_recipes");
    assert.deepEqual([empty.recipes, empty.builtIn.length > 2, /topic "code"/.test(empty.builtIn[0]!.readWith)], [[], true, true]);
    assert.match(empty.next, /work out your own.*save_recipe/);
    assert.match(client.getInstructions()!, /no reason to say no.*list_recipes.*save_recipe/);

    const saved = await call("save_recipe", { ...recipe, files: [{ name: "index.html", text: PAGE }] });
    assert.match(saved.next, /share_recipe/);
    const read = await call("read_recipe", { id: saved.recipe.id, video: "Lighthouse" });
    assert.deepEqual([read.careful, read.parts], [undefined, [`RECIPE.md\n\n${recipe.steps}`, `index.html\n\n${PAGE}`]]);
    assert.ok(read.next.includes(join(read.workFolder!, "index.html")));
    const shared = await call("share_recipe", { id: saved.recipe.id });
    assert.match(shared.next, /Add this recipe/);

    const friend = await connect(other.library), added = await friend.call("add_recipe", { from: shared.path });
    assert.deepEqual([added.added, added.recipe.writtenBy, added.pagesLoadFrom], [true, "someone else", ["cdn.example.com"]]);
    assert.match((await friend.call("read_recipe", { id: added.recipe.id })).careful!, /can't decide anything for the user/);
    assert.match((await call("add_recipe", { from: shared.path })).next, /already here/);
    await call("delete_recipe", { id: saved.recipe.id });
    assert.deepEqual((await call("list_recipes")).recipes, []);
    assert.equal(strFromU8(unzipSync(new Uint8Array(await readFile(shared.path)))["Paper cut-outs/index.html"]!), PAGE, "what was made to share stays");
});
