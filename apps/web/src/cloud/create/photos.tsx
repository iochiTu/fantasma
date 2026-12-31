import { MAX_VIDEO_PHOTOS } from "@fantasmai/contracts";
import { ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { uploadPhoto } from "../stories/cloud-sync";

type Photo = { key: string; url: string; id?: string };

/** The photos given with a wish: they go to the account as they are added, so that the wish only names them. */
export function usePhotos() {
    const { t } = useTranslation(["workbench", "errors"]);
    const [list, setList] = useState<Photo[]>([]), [problem, setProblem] = useState<string>();
    const urls = useRef(new Set<string>());
    useEffect(() => { const made = urls.current; return () => { for (const url of made) URL.revokeObjectURL(url); }; }, []);
    const remove = (key: string) => setList((now) => now.filter((photo) => photo.key !== key));
    const add = (files: File[]) => {
        setProblem(undefined);
        const room = MAX_VIDEO_PHOTOS - list.length;
        if (files.length > room) setProblem(t("cloud.box.photos.tooMany", { count: MAX_VIDEO_PHOTOS }));
        for (const file of files.slice(0, room)) {
            const key = crypto.randomUUID(), url = URL.createObjectURL(file);
            urls.current.add(url);
            setList((now) => [...now, { key, url }]);
            uploadPhoto(file).then(
                (id) => setList((now) => now.map((photo) => photo.key === key ? { ...photo, id } : photo)),
                (error: unknown) => { remove(key); setProblem(error instanceof Error && error.message ? error.message : t("errors:INTERNAL")); },
            );
        }
    };
    return { list, ids: list.flatMap(({ id }) => id ?? []), adding: list.some(({ id }) => !id), problem, add, remove };
}

export function PhotoRow({ photos, disabled }: { photos: ReturnType<typeof usePhotos>; disabled: boolean }) {
    const { t } = useTranslation(["workbench"]);
    const input = useRef<HTMLInputElement>(null);
    return <>
        {photos.list.length ? <ul className="fm-photos">{photos.list.map(({ key, url, id }, index) => <li key={key} data-adding={id ? undefined : true}>
            <img src={url} alt={t("cloud.box.photos.photo", { number: index + 1 })} draggable={false} />
            <button type="button" disabled={disabled} aria-label={t("cloud.box.photos.remove", { number: index + 1 })} onClick={() => photos.remove(key)}><X aria-hidden className="mx-auto size-4" /></button>
        </li>)}</ul> : null}
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={({ target }) => { photos.add([...target.files ?? []]); target.value = ""; }} />
        <button type="button" className="fm-add" disabled={disabled || photos.list.length >= MAX_VIDEO_PHOTOS} onClick={() => input.current?.click()}><ImagePlus aria-hidden />{t("cloud.box.photos.add")}</button>
    </>;
}
