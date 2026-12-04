"use client";

import { useEffect } from "react";
import { api } from "@/lib/api";
import { clearOperator } from "@/lib/operator";

const PING_MS = 30 * 60_000;

/**
 * 何も操作しないまま一定時間（初期値 4 時間。サーバーの設定 idle_hours）たったら、自動でログアウトする。
 * 画面を操作している間は、ときどきサーバーに知らせてログインを保つ。
 */
export default function IdleWatcher() {
  useEffect(() => {
    let idleMs = 4 * 3600_000;
    let last = Date.now();
    let lastPing = Date.now();
    let done = false;
    api
      .me()
      .then((r) => {
        if (r.idle_minutes) idleMs = r.idle_minutes * 60_000;
      })
      .catch(() => {});
    const logout = async () => {
      if (done) return;
      done = true;
      const msg = "一定時間操作が無かったため、自動でログアウトしました。もう一度ログインしてください。";
      clearOperator();
      await api.logout("一定時間操作がありませんでした").catch(() => {});
      window.dispatchEvent(new CustomEvent("eo-auth-required", { detail: msg }));
    };
    const check = () => {
      if (Date.now() - last > idleMs) logout();
    };
    const active = () => {
      check();
      if (done) return;
      last = Date.now();
      if (last - lastPing > PING_MS) {
        lastPing = last;
        api.me().catch(() => {});
      }
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((ev) => window.addEventListener(ev, active, { passive: true }));
    document.addEventListener("visibilitychange", check);
    const t = window.setInterval(check, 60_000);
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, active));
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(t);
    };
  }, []);
  return null;
}
