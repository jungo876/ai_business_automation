"use client";

import dynamic from "next/dynamic";

/** The widget depends on localStorage (visitor id), so it renders client-side only. */
export const WidgetLoader = dynamic(() => import("./widget-chat").then((m) => m.WidgetChat), {
  ssr: false,
  loading: () => <div className="h-screen bg-white" />,
});
