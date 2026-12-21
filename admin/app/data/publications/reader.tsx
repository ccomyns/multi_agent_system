"use client";

import dynamic from "next/dynamic";

export const Reader = dynamic(() => import("./pdf-pages"), {
  ssr: false, loading: () => <p role="status">Opening paper…</p>,
});
