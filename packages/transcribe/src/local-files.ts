/**
 * For the pages the local agent opens in its own browser: the files of its job, by id. The agent puts them in a file field of
 * the page, so the browser reads only the parts it needs from the disk, whatever their size. A browser that may not open a
 * file itself (some Linux packages) is sent all of it instead.
 */
export function localFiles(): (id: string) => Promise<Blob> {
    let chosen: Promise<Map<string, File>> | undefined;
    const choose = async () => {
        const field = Object.assign(document.createElement("input"), { type: "file", multiple: true, id: "fantasmai-files", hidden: true });
        document.body.append(field);
        const response = await fetch("files");
        const ids = response.ok ? await response.json() as string[] : [], files = [...field.files ?? []];
        return new Map(ids.flatMap((id, index) => (files[index] ? [[id, files[index]] as const] : [])));
    };
    return async (id) => {
        const file = (await (chosen ??= choose())).get(id);
        if (file && await file.slice(0, 1).arrayBuffer().then(({ byteLength }) => byteLength > 0, () => false)) return file;
        const response = await fetch(`file/${encodeURIComponent(id)}`);
        if (!response.ok) throw new Error(`Could not read ${id}`);
        return response.blob();
    };
}
