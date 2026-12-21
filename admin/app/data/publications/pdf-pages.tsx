"use client";

import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";
import s from "./papers.module.css";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url,
).toString();

// Preserve scroll height while releasing offscreen canvases for long proceedings.
function Sheet({number, width}: {number: number; width: number}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(number === 1);
  const [ratio, setRatio] = useState(11/8.5);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting),
      {rootMargin: "1200px 0px"});
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return <div className={s.sheet} ref={ref} style={{minHeight: width * ratio}} aria-label={`Page ${number}`}>
    {visible && width > 0 && <Page pageNumber={number} width={width}
      devicePixelRatio={Math.min(window.devicePixelRatio, 2, 3000/width)}
      loading={null} onLoadSuccess={page => setRatio(page.height / page.width)}/>}
  </div>;
}

const options = {rangeChunkSize: 512 * 1024};
export default function PdfPages({url}: {url: string}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width,setWidth] = useState(0);
  const [count,setCount] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return <section className={s.reader} aria-label="Paper reader" ref={ref}>
    <Document file={url} options={options} externalLinkTarget="_blank"
      onLoadSuccess={pdf => setCount(pdf.numPages)}
      onItemClick={({pageNumber}) => ref.current?.querySelectorAll("."+s.sheet)[pageNumber - 1]?.scrollIntoView()}
      loading={<p role="status">Opening paper…</p>}
      error={<p role="alert">The paper could not be loaded. Try reloading or use the conference button above.</p>}>
      {Array.from({length:count}, (_,i) => <Sheet key={i} number={i+1} width={width}/>)}
    </Document>
  </section>;
}
