import Link from "next/link";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { templates } from "../catalog";
import library from "@/components/library.module.css";
import s from "../videos.module.css";

export default function Templates() {
  return (
    <main className={`app-shell ${library.main}`}>
      <div className={library.content}>
        <Link className={s.back} href="/videos">
          <ArrowLeft size={16} />
          Video Library
        </Link>
        <h1 className={s.title}>Video Templates</h1>
        <div className={s.choices}>
          {templates.map((t) => (
            <Link
              href={"/videos/new?template=" + t.id}
              key={t.id}
              className={library.card}
            >
              <div className={s.art}>
                <svg aria-hidden viewBox="0 0 400 225">
                  {t.id === "lecture" ? (
                    <>
                      <rect width="400" height="225" fill="#f5efdf" />
                      {Array.from({ length: 10 }, (_, i) => (
                        <path key={i} stroke="#ded9ce" d={`M0 ${i * 24}H400`} />
                      ))}
                      <ellipse
                        cx="200"
                        cy="112"
                        rx="143"
                        ry="56"
                        transform="rotate(-18 200 112)"
                        fill="none"
                        stroke="#1947a5"
                        strokeWidth="2"
                        strokeDasharray="6 4"
                      />
                      <circle cx="200" cy="112" r="40" fill="#1947a5" />
                      <circle cx="306" cy="43" r="12" fill="#ec713c" />
                      <path
                        d="M306 43L268 68m0 0l6-13m-6 13l14 1"
                        fill="none"
                        stroke="#ec713c"
                        strokeWidth="3"
                      />
                    </>
                  ) : t.id === "motion" ? (
                    <>
                      <rect width="400" height="225" fill="#1a1546" />
                      {Array.from({ length: 18 }, (_, i) => (
                        <ellipse
                          key={i}
                          cx={72 + 15 * i}
                          cy={110 + 35 * Math.cos(i / 3)}
                          rx="46"
                          ry="64"
                          transform={`rotate(${i * 11} ${72 + i * 15} ${110 + 35 * Math.cos(i / 3)})`}
                          fill="none"
                          stroke={i < 10 ? "#52ead9" : "#ff8e7e"}
                          strokeWidth="2"
                        />
                      ))}
                    </>
                  ) : (
                    <>
                      <rect width="400" height="225" fill="#f1c58c" />
                      <circle cx="264" cy="78" r="43" fill="#fff1c9" />
                      <path
                        d="M0 133L110 49L230 148L365 68L400 96V225H0"
                        fill="#7a9484"
                      />
                      <path
                        d="M0 86L99 142L151 107L280 170L400 114V225H0"
                        fill="#346864"
                      />
                      <path d="M0 178Q135 211 400 128V225H0" fill="#103a3b" />
                    </>
                  )}
                </svg>
                <h2>
                  {t.name}
                  <ArrowUpRight size={18} />
                </h2>
                <p>{t.description}</p>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
