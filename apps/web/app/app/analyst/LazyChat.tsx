"use client";

import dynamic from "next/dynamic";

/** Keeps the chat in a file of its own (see Analyst.tsx). Nothing else belongs here: this part is in the page also when the chat is off. */
export default dynamic(() => import("./Chat"));
