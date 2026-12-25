import React, { useEffect, useMemo, useState } from "react";
import { onValue, ref, remove, set, update } from "firebase/database";
import { db } from "./firebase";

const DEFAULT_QUESTIONS = [
  {
    id: "q1",
    question: "スマホからQRコードで参加できるこのクイズアプリの同期先DBはどれ？",
    choices: ["Firebase Realtime Database", "Excelマクロ", "ローカル印刷", "FAX"],
    answerIndex: 0,
    durationSec: 15,
  },
  {
    id: "q2",
    question: "Viteの環境変数でブラウザ側に公開するときに先頭へつける接頭辞は？",
    choices: ["NEXT_", "VITE_", "REACT_", "ENV_"],
    answerIndex: 1,
    durationSec: 15,
  },
];

const ROOM_ID = "default-room";

function makeRoomCode() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

export default function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const initialRole = params.get("role") === "host" ? "host" : "player";
  const initialRoom = (params.get("room") || ROOM_ID).trim() || ROOM_ID;

  const [role, setRole] = useState(initialRole);
  const [roomId, setRoomId] = useState(initialRoom);
  const [nickname, setNickname] = useState("");
  const [joined, setJoined] = useState(false);
  const [playerId] = useState(() => {
    const saved = sessionStorage.getItem("qr
