"use client";
import { useEffect, useRef } from "react";
import { mount } from "./dashboard";
export default function Home() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => mount(root.current!), []);
  return <div className="mx-auto w-full max-w-[1380px]" ref={root} />;
}
