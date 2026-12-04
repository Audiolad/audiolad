"use client";

import { useEffect, useState } from "react";
import type { PlaylistAuthorPageChoice } from "@/lib/playlists/author-page-api";

type Props = { playlistId: string; visibility: string; inMenu?: boolean };

export default function PlaylistAuthorPageSettings({ playlistId, visibility, inMenu = false }: Props) {
  const [authors, setAuthors] = useState<PlaylistAuthorPageChoice[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/playlists/${playlistId}/author-pages`;

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const body = await response.json() as { authors: PlaylistAuthorPageChoice[] };
        if (!controller.signal.aborted) setAuthors(body.authors);
      } catch {
        if (!controller.signal.aborted) setError("Не удалось загрузить настройки страницы автора.");
      }
    })();
    return () => controller.abort();
  }, [url]);

  async function toggle(author: PlaylistAuthorPageChoice) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(url, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authorId: author.id, show: !author.show }),
      });
      if (!response.ok) throw new Error();
      setAuthors((current) => current.map((item) => item.id === author.id ? { ...item, show: !author.show } : item));
    } catch {
      setError("Не удалось сохранить выбор. Попробуйте ещё раз.");
    } finally { setBusy(false); }
  }

  if (!authors.length && !error) return null;
  return (
    <div className={inMenu ? "border-y border-[#eadff8] px-4 py-3" : "mt-5 rounded-[18px] border border-[#eadff8] p-4"}>
      {authors.length ? (
        <fieldset disabled={busy}>
          <legend className="text-sm font-medium">Показывать на моей странице</legend>
          {authors.map((author) => (
            <label key={author.id} className="mt-3 flex items-start gap-2 text-sm">
              <input type="checkbox" role={inMenu ? "menuitemcheckbox" : undefined}
                checked={author.show} aria-checked={author.show}
                onChange={() => void toggle(author)} className="mt-1 accent-[#7042c5]" />
              <span>{author.name}</span>
            </label>
          ))}
          {visibility !== "public" ? (
            <p className="mt-2 text-xs leading-5 text-[#7d70a2]">
              Выбор сохранится. Плейлист появится на странице автора, когда станет «Доступен всем».
            </p>
          ) : null}
        </fieldset>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-xs text-[#b34f63]">{error}</p> : null}
    </div>
  );
}
