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
    const saved = sessionStorage.getItem("qr_quiz_player_id");
    if (saved) return saved;
    const created = `p_${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem("qr_quiz_player_id", created);
    return created;
  });

  const [roomState, setRoomState] = useState({
    phase: "lobby",
    mode: "manual",
    currentIndex: 0,
    questionStartedAt: null,
    questions: DEFAULT_QUESTIONS,
  });
  const [players, setPlayers] = useState({});
  const [answers, setAnswers] = useState({});
  const [nowMs, setNowMs] = useState(Date.now());

  const [newQuestion, setNewQuestion] = useState("");
  const [newChoices, setNewChoices] = useState(["", "", "", ""]);
  const [newAnswerIndex, setNewAnswerIndex] = useState(0);
  const [newDuration, setNewDuration] = useState(15);

  const joinUrl = useMemo(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("room", roomId);
    url.searchParams.delete("role");
    return url.toString();
  }, [roomId]);

  const qrImageUrl = useMemo(() => {
    return `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(
      joinUrl
    )}`;
  }, [joinUrl]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const roomRef = ref(db, `rooms/${roomId}/state`);
    const playersRef = ref(db, `rooms/${roomId}/players`);
    const answersRef = ref(db, `rooms/${roomId}/answers`);

    const unsubRoom = onValue(roomRef, (snap) => {
      const val = snap.val();
      if (val) {
        setRoomState({
          phase: val.phase || "lobby",
          mode: val.mode || "manual",
          currentIndex: Number.isFinite(val.currentIndex) ? val.currentIndex : 0,
          questionStartedAt: val.questionStartedAt || null,
          questions:
            Array.isArray(val.questions) && val.questions.length > 0
              ? val.questions
              : DEFAULT_QUESTIONS,
        });
      } else {
        set(roomRef, {
          phase: "lobby",
          mode: "manual",
          currentIndex: 0,
          questionStartedAt: null,
          questions: DEFAULT_QUESTIONS,
        }).catch(() => {});
      }
    });

    const unsubPlayers = onValue(playersRef, (snap) => {
      setPlayers(snap.val() || {});
    });

    const unsubAnswers = onValue(answersRef, (snap) => {
      setAnswers(snap.val() || {});
    });

    return () => {
      unsubRoom();
      unsubPlayers();
      unsubAnswers();
    };
  }, [roomId]);

  const questions = roomState.questions || DEFAULT_QUESTIONS;
  const currentQuestion = questions[roomState.currentIndex] || questions[0];

  const remainingSec = useMemo(() => {
    if (roomState.phase !== "question" || !roomState.questionStartedAt) return 0;
    const duration = Number(currentQuestion?.durationSec) || 15;
    const elapsed = (nowMs - roomState.questionStartedAt) / 1000;
    return Math.max(0, Math.ceil(duration - elapsed));
  }, [roomState.phase, roomState.questionStartedAt, currentQuestion, nowMs]);

  useEffect(() => {
    if (role !== "host") return;
    if (roomState.mode !== "auto") return;
    if (roomState.phase !== "question") return;
    if (remainingSec > 0) return;

    revealAnswer();
  }, [role, roomState.mode, roomState.phase, remainingSec]);

  const leaderboard = useMemo(() => {
    const scores = {};
    Object.entries(players).forEach(([pid, p]) => {
      scores[pid] = {
        id: pid,
        name: p?.name || "参加者",
        score: 0,
        correctCount: 0,
      };
    });

    questions.forEach((q) => {
      const qAnswers = answers?.[q.id] || {};
      Object.entries(qAnswers).forEach(([pid, ans]) => {
        if (!scores[pid]) {
          scores[pid] = {
            id: pid,
            name: ans?.name || "参加者",
            score: 0,
            correctCount: 0,
          };
        }
        if (ans?.choiceIndex === q.answerIndex) {
          scores[pid].correctCount += 1;
          const speedBonus = Math.max(0, Math.min(50, Math.round((ans?.speedBonus || 0) * 50)));
          scores[pid].score += 100 + speedBonus;
        }
      });
    });

    return Object.values(scores).sort((a, b) => b.score - a.score);
  }, [players, answers, questions]);

  async function handleJoin(e) {
    e.preventDefault();
    const trimmed = nickname.trim();
    if (!trimmed) return;
    await set(ref(db, `rooms/${roomId}/players/${playerId}`), {
      name: trimmed,
      joinedAt: Date.now(),
    });
    setJoined(true);
  }

  async function handleSubmitAnswer(choiceIndex) {
    if (!currentQuestion || roomState.phase !== "question") return;
    const durationMs = (Number(currentQuestion.durationSec) || 15) * 1000;
    const elapsedMs = Math.max(0, Date.now() - (roomState.questionStartedAt || Date.now()));
    const speedBonus = Math.max(0, Math.min(1, 1 - elapsedMs / durationMs));

    await set(ref(db, `rooms/${roomId}/answers/${currentQuestion.id}/${playerId}`), {
      name: nickname.trim() || players[playerId]?.name || "参加者",
      choiceIndex,
      speedBonus,
      submittedAt: Date.now(),
    });
  }

  async function startQuestion(index) {
    const safeIndex = Math.max(0, Math.min(index, questions.length - 1));
    await update(ref(db, `rooms/${roomId}/state`), {
      phase: "question",
      currentIndex: safeIndex,
      questionStartedAt: Date.now(),
    });
  }

  async function revealAnswer() {
    await update(ref(db, `rooms/${roomId}/state`), {
      phase: "reveal",
    });
  }

  async function nextQuestionOrFinish() {
    const nextIdx = roomState.currentIndex + 1;
    if (nextIdx >= questions.length) {
      await update(ref(db, `rooms/${roomId}/state`), {
        phase: "finished",
      });
    } else {
      await startQuestion(nextIdx);
    }
  }

  async function resetGame() {
    await remove(ref(db, `rooms/${roomId}/answers`));
    await update(ref(db, `rooms/${roomId}/state`), {
      phase: "lobby",
      currentIndex: 0,
      questionStartedAt: null,
    });
  }

  async function addQuestion(e) {
    e.preventDefault();
    const cleanedChoices = newChoices.map((c) => c.trim()).filter(Boolean);
    if (!newQuestion.trim() || cleanedChoices.length < 2) return;
    const nextList = [
      ...questions,
      {
        id: `q_${Date.now()}`,
        question: newQuestion.trim(),
        choices: cleanedChoices,
        answerIndex: Math.min(newAnswerIndex, cleanedChoices.length - 1),
        durationSec: Math.max(5, Number(newDuration) || 15),
      },
    ];
    await update(ref(db, `rooms/${roomId}/state`), { questions: nextList });
    setNewQuestion("");
    setNewChoices(["", "", "", ""]);
    setNewAnswerIndex(0);
  }

  const myAnswer = currentQuestion ? answers?.[currentQuestion.id]?.[playerId] : null;
  const currentAnswerCount = currentQuestion
    ? Object.keys(answers?.[currentQuestion.id] || {}).length
    : 0;
    return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={styles.title}>QRリアルタイムクイズ</h1>
          <div style={styles.meta}>
            ルーム: <strong>{roomId}</strong> / 参加者: <strong>{Object.keys(players).length}人</strong>
          </div>
        </div>
        <div style={styles.roleSwitch}>
          <button
            type="button"
            onClick={() => setRole("player")}
            style={{ ...styles.btn, ...(role === "player" ? styles.btnPrimary : styles.btnGhost) }}
          >
            参加者
          </button>
          <button
            type="button"
            onClick={() => setRole("host")}
            style={{ ...styles.btn, ...(role === "host" ? styles.btnPrimary : styles.btnGhost) }}
          >
            主催者
          </button>
        </div>
      </header>

      {role === "host" ? (
        <main style={styles.grid}>
          <section style={styles.card}>
            <h2 style={styles.h2}>QRコード・進行コントロール</h2>
            <div style={styles.row}>
              <input
                value={roomId}
                onChange={(e) => setRoomId(e.target.value.trim() || ROOM_ID)}
                style={styles.input}
                placeholder="ルームID"
              />
              <button
                type="button"
                onClick={() => setRoomId(makeRoomCode())}
                style={styles.btnGhost}
              >
                新コード
              </button>
            </div>

            <div style={styles.qrBox}>
              <img src={qrImageUrl} alt="参加用QRコード" style={styles.qrImg} />
              <div style={styles.smallText}>参加者URL: {joinUrl}</div>
            </div>

            <div style={styles.row}>
              <button
                type="button"
                onClick={() =>
                  update(ref(db, `rooms/${roomId}/state`), {
                    mode: roomState.mode === "auto" ? "manual" : "auto",
                  })
                }
                style={styles.btnGhost}
              >
                進行モード: {roomState.mode === "auto" ? "自動進行" : "手動発表"}
              </button>
              <button type="button" onClick={resetGame} style={styles.btnDanger}>
                集計リセット
              </button>
            </div>

            <div style={styles.controlButtons}>
              <button
                type="button"
                onClick={() => startQuestion(roomState.currentIndex)}
                style={styles.btnPrimary}
              >
                第{roomState.currentIndex + 1}問を出題
              </button>
              <button type="button" onClick={revealAnswer} style={styles.btnGhost}>
                正解を発表（手動）
              </button>
              <button type="button" onClick={nextQuestionOrFinish} style={styles.btnPrimary}>
                {roomState.currentIndex + 1 >= questions.length ? "結果発表へ" : "次の問題へ"}
              </button>
            </div>

            <div style={styles.statusLine}>
              状態: <strong>{roomState.phase}</strong> / 回答数:{" "}
              <strong>
                {currentAnswerCount} / {Object.keys(players).length}
              </strong>
              {roomState.phase === "question" && (
                <>
                  {" "}
                  / 残り: <strong>{remainingSec}秒</strong>
                </>
              )}
            </div>
          </section>

          <section style={styles.card}>
            <h2 style={styles.h2}>問題・答えの追加</h2>
            <form onSubmit={addQuestion} style={styles.form}>
              <input
                value={newQuestion}
                onChange={(e) => setNewQuestion(e.target.value)}
                placeholder="問題文を入力"
                style={styles.input}
              />
              {newChoices.map((c, idx) => (
                <input
                  key={idx}
                  value={c}
                  onChange={(e) => {
                    const copy = [...newChoices];
                    copy[idx] = e.target.value;
                    setNewChoices(copy);
                  }}
                  placeholder={`選択肢 ${idx + 1}`}
                  style={styles.input}
                />
              ))}
              <div style={styles.row}>
                <label style={styles.smallText}>
                  正解:
                  <select
                    value={newAnswerIndex}
                    onChange={(e) => setNewAnswerIndex(Number(e.target.value))}
                    style={styles.select}
                  >
                    <option value={0}>選択肢 1</option>
                    <option value={1}>選択肢 2</option>
                    <option value={2}>選択肢 3</option>
                    <option value={3}>選択肢 4</option>
                  </select>
                </label>
                <label style={styles.smallText}>
                  秒数:
                  <input
                    type="number"
                    min={5}
                    max={120}
                    value={newDuration}
                    onChange={(e) => setNewDuration(Number(e.target.value))}
                    style={{ ...styles.input, width: 76 }}
                  />
                </label>
              </div>
              <button type="submit" style={styles.btnPrimary}>
                問題を追加
              </button>
            </form>

            <h3 style={styles.h3}>登録済み問題（{questions.length}問）</h3>
            <ol style={styles.list}>
              {questions.map((q, idx) => (
                <li key={q.id || idx} style={styles.listItem}>
                  <div>
                    <strong>Q{idx + 1}.</strong> {q.question}
                  </div>
                  <button
                    type="button"
                    onClick={() => startQuestion(idx)}
                    style={styles.btnMini}
                  >
                    この問題へ
                  </button>
                </li>
              ))}
            </ol>
          </section>

          <section style={styles.card}>
            <h2 style={styles.h2}>リアルタイム集計</h2>
            <ol style={styles.ranking}>
              {leaderboard.map((row, i) => (
                <li key={row.id} style={styles.rankRow}>
                  <span>
                    {i + 1}位 {row.name}
                  </span>
                  <strong>{row.score} pt</strong>
                </li>
              ))}
            </ol>
          </section>
        </main>
      ) : (
        <main style={styles.singleCol}>
          {!joined ? (
            <section style={styles.card}>
              <h2 style={styles.h2}>ニックネームを入力して参加</h2>
              <form onSubmit={handleJoin} style={styles.form}>
                <input
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="例: たろう"
                  style={styles.input}
                  maxLength={20}
                  required
                />
                <button type="submit" style={styles.btnPrimary}>
                  クイズに参加する
                </button>
              </form>
            </section>
          ) : roomState.phase === "lobby" ? (
            <section style={styles.card}>
              <h2 style={styles.h2}>待機中</h2>
              <p style={styles.text}>
                <strong>{nickname}</strong> さん、参加完了です。主催者が第1問を出すまでお待ちください。
              </p>
            </section>
          ) : roomState.phase === "finished" ? (
            <section style={styles.card}>
              <h2 style={styles.h2}>最終結果</h2>
              <ol style={styles.ranking}>
                {leaderboard.map((row, i) => (
                  <li key={row.id} style={styles.rankRow}>
                    <span>
                      {i + 1}位 {row.name}
                    </span>
                    <strong>{row.score} pt</strong>
                  </li>
                ))}
              </ol>
            </section>
          ) : (
            <section style={styles.card}>
              <div style={styles.meta}>
                第{roomState.currentIndex + 1}問 / {questions.length}問
                {roomState.phase === "question" && ` ・ 残り ${remainingSec}秒`}
              </div>
              <h2 style={styles.h2}>{currentQuestion?.question}</h2>

              <div style={styles.choices}>
                {(currentQuestion?.choices || []).map((choice, idx) => {
                  const isSelected = myAnswer?.choiceIndex === idx;
                  const isCorrect = currentQuestion?.answerIndex === idx;
                  let extraStyle = {};
                  if (roomState.phase === "reveal") {
                    if (isCorrect) extraStyle = styles.choiceCorrect;
                    else if (isSelected) extraStyle = styles.choiceWrong;
                  } else if (isSelected) {
                    extraStyle = styles.choiceSelected;
                  }

                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={roomState.phase !== "question" || Boolean(myAnswer)}
                      onClick={() => handleSubmitAnswer(idx)}
                      style={{ ...styles.choiceBtn, ...extraStyle }}
                    >
                      {choice}
                    </button>
                  );
                })}
              </div>

              {myAnswer && roomState.phase === "question" && (
                <p style={styles.text}>回答を送信しました。結果発表をお待ちください。</p>
              )}

              {roomState.phase === "reveal" && (
                <p style={styles.text}>
                  正解は「<strong>{currentQuestion?.choices?.[currentQuestion?.answerIndex]}</strong>」です！
                </p>
              )}
            </section>
          )}
        </main>
      )}
    </div>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    background: "#0f172a",
    color: "#f8fafc",
    fontFamily: "system-ui, -apple-system, sans-serif",
    padding: 16,
  },
  header: {
    maxWidth: 1040,
    margin: "0 auto 16px",
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  title: { margin: 0, fontSize: 22 },
  meta: { fontSize: 13, color: "#cbd5e1", marginTop: 4 },
  roleSwitch: { display: "flex", gap: 8 },
  grid: {
    maxWidth: 1040,
    margin: "0 auto",
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
    gap: 16,
  },
  singleCol: { maxWidth: 520, margin: "0 auto" },
  card: {
    background: "#1e293b",
    borderRadius: 14,
    padding: 16,
    border: "1px solid #334155",
  },
  h2: { margin: "0 0 12px", fontSize: 18 },
  h3: { margin: "16px 0 8px", fontSize: 15 },
  text: { margin: "12px 0 0", lineHeight: 1.6, color: "#e2e8f0" },
  smallText: { fontSize: 12, color: "#cbd5e1", wordBreak: "break-all" },
  form: { display: "flex", flexDirection: "column", gap: 8 },
  row: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 8 },
  input: {
    flex: 1,
    minWidth: 0,
    padding: "10px 12px",
    borderRadius: 10,
    border: "1px solid #475569",
    background: "#0f172a",
    color: "#f8fafc",
    fontSize: 14,
  },
  select: {
    marginLeft: 6,
    padding: "8px 10px",
    borderRadius: 8,
    border: "1px solid #475569",
    background: "#0f172a",
    color: "#f8fafc",
  },
  qrBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    background: "#0f172a",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 8,
  },
  qrImg: { width: 180, height: 180, borderRadius: 8, background: "#fff", padding: 6 },
  controlButtons: { display: "flex", flexDirection: "column", gap: 8, marginTop: 12 },
  statusLine: { marginTop: 12, fontSize: 13, color: "#e2e8f0" },
  btn: { padding: "8px 12px", borderRadius: 10, border: "none", cursor: "pointer", fontWeight: 600 },
  btnPrimary: {
    padding: "10px 14px",
    borderRadius: 10,
    border: "none",
    background: "#3b82f6",
    color: "#fff",
    fontWeight: 700,
    cursor: "pointer",
  },
  btnGhost: {
    padding: "10px 14px",
    borderRadius: 10,
    border: "1px solid #475569",
    background: "#0f172a",
    color: "#f8fafc",
    fontWeight: 600,
    cursor: "pointer",
  },
  btnDanger: {
    padding: "10px 14px",
    borderRadius: 10,
    border: "none",
    background: "#dc2626",
    color: "#fff",
    fontWeight: 600,
    cursor: "pointer",
  },
  btnMini: {
    padding: "6px 10px",
    borderRadius: 8,
    border: "1px solid #475569",
    background: "#0f172a",
    color: "#f8fafc",
    cursor: "pointer",
    fontSize: 12,
  },
  list: { paddingLeft: 18, margin: 0, display: "flex", flexDirection: "column", gap: 8 },
  listItem: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 },
  ranking: { paddingLeft: 18, margin: 0, display: "flex", flexDirection: "column", gap: 8 },
  rankRow: { display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #334155" },
  choices: { display: "flex", flexDirection: "column", gap: 10, marginTop: 12 },
  choiceBtn: {
    padding: "14px 16px",
    borderRadius: 12,
    border: "1px solid #475569",
    background: "#0f172a",
    color: "#f8fafc",
    textAlign: "left",
    fontSize: 15,
    fontWeight: 600,
    cursor: "pointer",
  },
  choiceSelected: { borderColor: "#3b82f6", background: "#1d4ed8" },
  choiceCorrect: { borderColor: "#16a34a", background: "#15803d" },
  choiceWrong: { borderColor: "#dc2626", background: "#991b1b" },
};
