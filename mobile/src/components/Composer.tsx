import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Keyboard, ScrollView, TextInput, View } from "react-native";
import * as Haptics from "expo-haptics";
import { api, type SkillView } from "@/lib/api";
import { attachmentNote, attachmentsTail, ATTACHMENTS_DIR, pastedBlock, sendStamp } from "@/lib/attachments";
import { clearDraft, flushDraft, loadDraft, saveDraft, takePrefill } from "@/lib/draft";
import { expandMentions, mentionAt, type MentionState } from "@/lib/mention";
import { slashAt, stripSlashToken, typedSkillToken, type SlashState } from "@/lib/slash";
import { smartJoin, useVoiceSupported } from "@/hooks/useVoiceInput";
import { useTheme } from "@/theme/ThemeContext";
import { fonts, radius, type } from "@/theme/tokens";
import { T } from "./ui/AppText";
import { Icon } from "./ui/Icon";
import { VoiceButton } from "./VoiceButton";
import { VoiceOverlay } from "./voice/VoiceOverlay";
import { PressScale, ScalePresence, SPRING } from "@/components/motion";
import { AttachmentChips, AttachmentPreview } from "./composer/AttachmentChips";
import { AttachSheet } from "./composer/AttachRows";
import { useAttachments } from "./composer/useAttachments";

/**
 * The SendBar, at web parity: `@` file mentions backed by /files.json, `/` skill menu
 * backed by /skills.json — both insert chips, not text — attachments (a picked file, a photo, a
 * long paste) uploaded into the box on send and listed at the end of the message, a circular icon
 * send button, and a hint line. One input, one destination; the side chat has its own input in its sheet.
 */
export function Composer({
  session,
  onSend,
  running,
  sleeping,
  disabled,
  placeholder,
  accessoryLeft,
  accessoryRight,
  draftKey,
  onStop,
  prefill,
}: {
  session?: string;
  onSend: (text: string) => Promise<void> | void;
  running?: boolean;
  sleeping?: boolean;
  disabled?: boolean;
  placeholder?: string;
  accessoryLeft?: React.ReactNode;
  accessoryRight?: React.ReactNode;
  /** When set (e.g. `box:<name>`), unsent text survives leaving the thread or an app restart. */
  draftKey?: string;
  /** Stop the running turn. Shown next to send only while `running`; the thread wires `/interrupt.json`. */
  onStop?: () => void;
  /** Text pushed in by the screen while mounted (e.g. "ask again"); a new `nonce` applies it. */
  prefill?: { text: string; nonce: number } | null;
}) {
  const { palette } = useTheme();
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<string[]>([]);
  const [skill, setSkill] = useState<string | null>(null);
  const [skills, setSkills] = useState<SkillView[]>([]);
  const [mention, setMention] = useState<MentionState | null>(null);
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [fileHits, setFileHits] = useState<string[]>([]);
  const sendScale = useRef(new Animated.Value(0)).current;
  const hasContent = useRef(false);
  const inputRef = useRef<TextInput>(null);
  const [stopping, setStopping] = useState(false);
  const stopFallback = useRef<number | undefined>(undefined);
  // Drafts are saved only after the restore settled, so the empty first render never erases one.
  const draftReady = useRef(false);
  const textRef = useRef(text);
  textRef.current = text;
  // Attachments: pictures, PDFs, documents, a long passage pasted as text. Kept as data URLs for
  // the chips, uploaded under /workspace/.attachments on send, and listed at the end of the message
  // so the agent opens them with Read (composer/useAttachments.ts). A mistake (too big, unreadable)
  // shows on the hint line until the next edit.
  const [attachNote, setAttachNote] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const att = useAttachments({
    onError: setAttachNote,
    onInsertText: (pasted) => {
      const prev = textRef.current;
      const next = prev ? `${prev.replace(/\s+$/, "")}\n\n${pasted}` : pasted;
      textRef.current = next;
      setText(next);
      setCaret(next.length);
      syncSendButton(next, files, skill);
    },
  });
  const attCount = useRef(0);
  attCount.current = att.items.length;
  useEffect(() => {
    syncSendButton(textRef.current, files, skill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [att.items.length]);

  // Mount: a one-shot prefill (handed off by another screen) wins; otherwise the saved draft, if
  // the box is still empty by the time it loads.
  useEffect(() => {
    let cancelled = false;
    const pre = takePrefill();
    if (pre) {
      setText(pre);
      setCaret(pre.length);
      syncSendButton(pre, files, skill);
    }
    if (!draftKey) {
      draftReady.current = true;
      return;
    }
    loadDraft(draftKey).then((d) => {
      if (cancelled) return;
      if (d && !textRef.current) {
        setText(d);
        setCaret(d.length);
        syncSendButton(d, files, skill);
      }
      draftReady.current = true;
    });
    return () => {
      cancelled = true;
      // Leaving the thread: write whatever is still waiting on the debounce.
      if (draftKey) flushDraft(draftKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);
  useEffect(() => {
    if (draftKey && draftReady.current) saveDraft(draftKey, text);
  }, [draftKey, text]);
  useEffect(() => {
    if (!prefill?.text) return;
    setText(prefill.text);
    setCaret(prefill.text.length);
    syncSendButton(prefill.text, files, skill);
    inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill?.nonce]);
  useEffect(() => {
    if (!running) setStopping(false);
  }, [running]);
  useEffect(() => () => clearTimeout(stopFallback.current), []);

  // Voice mode: the overlay captures a whole take; it lands at the caret through the same path
  // typed text takes, so chips and menus keep working. Sending stays behind the button.
  const voiceSupported = useVoiceSupported();
  const [voiceOpen, setVoiceOpen] = useState(false);
  const insertSpoken = (spoken: string) => {
    setVoiceOpen(false);
    if (!spoken) return;
    setText((prev) => {
      const at = inputRef.current?.isFocused() ? Math.min(caret, prev.length) : prev.length;
      const glue = smartJoin(prev.slice(0, at), spoken);
      const next = prev.slice(0, at) + glue + prev.slice(at);
      setCaret(at + glue.length);
      syncSendButton(next, files, skill);
      return next;
    });
  };

  useEffect(() => {
    if (!session) return;
    api.skills().then((r) => setSkills(r.skills.filter((s) => s.enabled))).catch(() => {});
  }, [session]);

  // Debounced file search while the @ menu is open.
  useEffect(() => {
    if (!mention || !session) {
      setFileHits([]);
      return;
    }
    // A slower reply for an older query must not replace the hits for what is typed now.
    let cancelled = false;
    const t = setTimeout(() => {
      api
        .files(session, mention.query)
        .then((r) => !cancelled && setFileHits(r.files.slice(0, 8)))
        .catch(() => !cancelled && setFileHits([]));
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [mention?.query, mention, session]);

  const syncSendButton = (t: string, f: string[], s: string | null) => {
    const has = !!t.trim() || f.length > 0 || !!s || attCount.current > 0;
    if (has !== hasContent.current) {
      hasContent.current = has;
      Animated.spring(sendScale, { toValue: has ? 1 : 0, useNativeDriver: true, ...SPRING.release }).start();
    }
  };

  const updateText = (t: string, c = caret) => {
    if (attachNote) setAttachNote(null);
    // A long passage pasted in one go becomes a "Pasted text" chip instead of filling the box.
    if (session) {
      const paste = pastedBlock(textRef.current, t);
      if (paste) {
        att.addPasted(paste.block);
        t = paste.rest;
        c = Math.min(c, t.length);
      }
    }
    // Hand-typing a complete `/name ` converts to a chip, like the web.
    if (!skill) {
      const tok = typedSkillToken(t);
      if (tok && skills.some((s) => s.name === tok.name)) {
        setSkill(tok.name);
        t = t.slice(0, tok.start) + t.slice(tok.start + tok.length);
      }
    }
    textRef.current = t;
    setText(t);
    syncSendButton(t, files, skill);
    if (session) {
      setMention(mentionAt(t, Math.min(c, t.length)));
      setSlash(skill ? null : slashAt(t, Math.min(c, t.length)));
    } else {
      setMention(null);
      setSlash(null);
    }
  };

  const pickFile = (path: string) => {
    if (mention) {
      const before = text.slice(0, mention.start);
      const after = text.slice(mention.start + 1 + mention.query.length);
      setText((before + after).replace(/ $/, ""));
    }
    const next = files.includes(path) ? files : [...files, path];
    setFiles(next);
    setMention(null);
    syncSendButton(text, next, skill);
    inputRef.current?.focus();
  };

  const pickSkill = (name: string) => {
    if (slash) {
      const r = stripSlashToken(text, slash.start);
      setText(r.value);
    }
    setSkill(name);
    setSlash(null);
    syncSendButton(text, files, name);
    inputRef.current?.focus();
  };

  // `busy` is state, so two taps before the re-render both read false: the ref closes that gap.
  const sendingRef = useRef(false);
  const send = async () => {
    let t = text.trim();
    const attached = att.items;
    if ((!t && !files.length && !skill && !attached.length) || busy || sendingRef.current) return;
    if (att.pendingRef.current > 0) {
      // A picked file is still being read; sending now would drop it. Retry once the read lands.
      setTimeout(() => void send(), 60);
      return;
    }
    if (attached.length && /^\/compact\b/.test(t)) {
      setAttachNote("Send /compact on its own — attachments go with a normal message.");
      return;
    }
    sendingRef.current = true;
    Keyboard.dismiss();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    // Clear the box BEFORE the round-trip — the thread echoes the message optimistically, and a
    // composer that stays full for seconds reads as "the send didn't take". On failure the draft
    // is restored so nothing is lost.
    const draft = { text, files, skill };
    setText("");
    setFiles([]);
    setSkill(null);
    setMention(null);
    setSlash(null);
    att.reset();
    attCount.current = 0;
    syncSendButton("", [], null);
    setBusy(true);
    try {
      if (files.length) t = `${t}\n\nFiles: ${files.map((f) => `@${f}`).join(" ")}`;
      t = expandMentions(t);
      if (skill) t = `/${skill}${t ? ` ${t}` : ""}`;
      // Upload the attachments first so the message can name their in-box paths; the tail's
      // wording is the web's, byte for byte, so the thread folds it back into chips.
      if (attached.length && session) {
        const stamp = sendStamp();
        const listed: { path: string; kind: (typeof attached)[number]["kind"]; note?: string }[] = [];
        for (const [i, a] of attached.entries()) {
          const rel = `${ATTACHMENTS_DIR}/${stamp}-${i + 1}-${a.name}`;
          await api.writeFile(session, rel, a.dataUrl, "base64");
          listed.push({ path: `/workspace/${rel}`, kind: a.kind, note: attachmentNote(a) });
        }
        t = `${t}${t ? "\n\n" : ""}${attachmentsTail(listed)}`;
      }
      await onSend(t);
      if (draftKey) clearDraft(draftKey);
    } catch (e) {
      setText(draft.text);
      setFiles(draft.files);
      setSkill(draft.skill);
      att.reset(attached);
      attCount.current = attached.length;
      if (attached.length) setAttachNote(`Could not send — ${e instanceof Error ? e.message : String(e)}`);
      syncSendButton(draft.text, draft.files, draft.skill);
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };

  const slashHits = slash ? skills.filter((s) => s.name.includes(slash.query)).slice(0, 6) : [];
  const menuOpen = (mention && fileHits.length > 0) || slashHits.length > 0;

  const hint = attachNote
    ? attachNote
    : sleeping
    ? "Waking the sandbox. Type ahead — it is sent the moment the machine is back."
    : running
      ? "The agent is mid-turn. Your message is queued and delivered when this turn finishes."
      : null;

  const dictating = voiceOpen;

  return (
    <View style={{ gap: 6 }}>
      <VoiceOverlay open={voiceOpen} onDone={insertSpoken} onCancel={() => setVoiceOpen(false)} />
      <AttachSheet visible={attachOpen} onClose={() => setAttachOpen(false)} list={att} />
      <AttachmentPreview list={att} />
      {/* @ / menus float above the composer */}
      {menuOpen && (
        <View
          style={{
            backgroundColor: palette.popover,
            borderWidth: 1,
            borderColor: palette.border,
            borderRadius: radius.xl,
            maxHeight: 260,
            overflow: "hidden",
          }}
        >
          <ScrollView keyboardShouldPersistTaps="always">
            {slashHits.map((s) => (
              <PressScale
                key={s.name}
                onPress={() => pickSkill(s.name)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  backgroundColor: pressed ? palette.accent : "transparent",
                })}
              >
                <Icon name="zap" size={13} color={palette.live} />
                <T variant="meta" mono weight="medium">
                  /{s.name}
                </T>
                <T variant="micro" tone="faint" numberOfLines={1} style={{ flex: 1 }}>
                  {s.description}
                </T>
              </PressScale>
            ))}
            {mention &&
              fileHits.map((f) => (
                <PressScale
                  key={f}
                  onPress={() => pickFile(f)}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    backgroundColor: pressed ? palette.accent : "transparent",
                  })}
                >
                  <Icon name="file" size={13} color={palette.mutedForeground} />
                  <T variant="meta" mono weight="medium" numberOfLines={1}>
                    {f.split("/").pop()}
                  </T>
                  <T variant="micro" mono tone="faint" numberOfLines={1} style={{ flex: 1, textAlign: "right" }}>
                    {f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ""}
                  </T>
                </PressScale>
              ))}
          </ScrollView>
        </View>
      )}

      {/* Attachments: a row of tiles and cards, scrolling sideways past the fourth. */}
      <AttachmentChips list={att} />

      {/* Chips: picked skill + mentioned files */}
      {(skill || files.length > 0) && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {skill && (
            <PressScale
              hitSlop={10}
              accessibilityLabel={`Remove /${skill}`}
              onPress={() => {
                setSkill(null);
                syncSendButton(text, files, null);
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingVertical: 4,
                paddingHorizontal: 10,
                borderRadius: radius.pill,
                backgroundColor: palette.accent,
                borderWidth: 1,
                borderColor: palette.live,
              }}
            >
              <Icon name="zap" size={11} color={palette.live} />
              <T variant="micro" mono weight="semibold" tone="live">
                /{skill}
              </T>
              <Icon name="x" size={11} color={palette.faint} />
            </PressScale>
          )}
          {files.map((f) => (
            <PressScale
              key={f}
              hitSlop={10}
              accessibilityLabel={`Remove ${f.split("/").pop()}`}
              onPress={() => {
                const next = files.filter((x) => x !== f);
                setFiles(next);
                syncSendButton(text, next, skill);
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingVertical: 4,
                paddingHorizontal: 10,
                borderRadius: radius.pill,
                backgroundColor: palette.secondary,
              }}
            >
              <Icon name="file" size={11} color={palette.mutedForeground} />
              <T variant="micro" mono numberOfLines={1} style={{ maxWidth: 180 }}>
                {f.split("/").pop()}
              </T>
              <Icon name="x" size={11} color={palette.faint} />
            </PressScale>
          ))}
        </View>
      )}

      {accessoryLeft || accessoryRight ? (
        <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
          {accessoryLeft}
          <View style={{ flex: 1 }} />
          {accessoryRight}
        </View>
      ) : null}

      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          gap: 8,
          borderWidth: dictating ? 1.5 : 1,
          borderColor: dictating ? palette.live : sleeping ? palette.sleep : palette.input,
          borderRadius: radius["2xl"] + 6,
          backgroundColor: palette.card,
          paddingLeft: 12,
          paddingRight: 6,
          paddingVertical: 6,
        }}
      >
        {session ? (
          <PressScale
            onPress={() => {
              const insert = text && !/\s$/.test(text) ? " @" : "@";
              const t = text + insert;
              setText(t);
              setCaret(t.length);
              setMention(mentionAt(t, t.length));
              inputRef.current?.focus();
            }}
            hitSlop={12}
            accessibilityLabel="Mention a file"
            style={{ paddingBottom: 10 }}
          >
            <Icon name="at-sign" size={17} color={palette.faint} />
          </PressScale>
        ) : null}
        {session ? (
          <PressScale
            onPress={() => {
              Keyboard.dismiss();
              setAttachOpen(true);
            }}
            hitSlop={12}
            disabled={disabled}
            accessibilityLabel="Attach a file, image or photo"
            style={{ paddingBottom: 10 }}
          >
            <Icon name="paperclip" size={17} color={att.items.length ? palette.foreground : palette.faint} />
          </PressScale>
        ) : null}
        <TextInput
          ref={inputRef}
          value={text}
          onChangeText={(t) => updateText(t, caret + (t.length - text.length))}
          onSelectionChange={(e) => {
            const c = e.nativeEvent.selection.start;
            setCaret(c);
            if (session) {
              // Same batch as onChangeText; the closure `text` is stale, the ref is not.
              setMention(mentionAt(textRef.current, c));
              setSlash(skill ? null : slashAt(textRef.current, c));
            }
          }}
          placeholder={
            placeholder ??
            (skill
              ? `Add details for /${skill} — or just send…`
              : sleeping
                ? "Type ahead — sends once the sandbox is awake…"
                : running
                  ? "Queue a follow-up for when this turn finishes…"
                  : "Send a follow-up…  ( / skills · @ files )")
          }
          placeholderTextColor={palette.faint}
          multiline
          // Enter sends (like the web); the keyboard drops so the reply is
          // visible. Long text still wraps — there is no Shift+Enter on a phone,
          // and pasted newlines are preserved.
          submitBehavior="blurAndSubmit"
          returnKeyType="send"
          onSubmitEditing={() => void send()}
          editable={!disabled}
          style={{
            flex: 1,
            color: palette.foreground,
            fontFamily: fonts.sans,
            fontSize: type.body.fontSize,
            maxHeight: 120,
            paddingTop: 8,
            paddingBottom: 8,
          }}
        />
        {voiceSupported && (
          <View style={{ paddingBottom: 2 }}>
            <VoiceButton onPress={() => setVoiceOpen(true)} />
          </View>
        )}
        {/* Stop the turn — only while the agent is working, and only when the thread wired it. A
            hairline ring with a square, not a filled red button: it is an interrupt, not a destroy. */}
        <ScalePresence visible={!!onStop && !!running}>
          <PressScale
            onPress={() => {
              if (stopping) return;
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              setStopping(true);
              // The thread's `running` flips false once the turn actually stops; until then the
              // control shows it took, and lets go after a few seconds if the state never arrives.
              clearTimeout(stopFallback.current);
              stopFallback.current = setTimeout(() => setStopping(false), 4000) as unknown as number;
              onStop?.();
            }}
            disabled={disabled || stopping}
            accessibilityLabel="Stop the running turn"
            style={({ pressed }) => ({
              width: 38,
              height: 38,
              borderRadius: 19,
              borderWidth: 1,
              borderColor: palette.lineStrong,
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 1,
              opacity: pressed || stopping ? 0.6 : 1,
            })}
          >
            {stopping ? (
              <ActivityIndicator size="small" color={palette.foreground} />
            ) : (
              <View style={{ width: 12, height: 12, borderRadius: 2, backgroundColor: palette.foreground }} />
            )}
          </PressScale>
        </ScalePresence>
        <Animated.View
          pointerEvents={hasContent.current ? "auto" : "none"}
          style={{ transform: [{ scale: sendScale.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) }], opacity: sendScale }}
        >
          <PressScale
            onPress={send}
            disabled={disabled || busy}
            hitSlop={6}
            accessibilityLabel={running ? "Queue message" : "Send"}
            accessibilityState={{ disabled: disabled || busy, busy }}
            style={{
              width: 38,
              height: 38,
              borderRadius: 19,
              backgroundColor: palette.primary,
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 1,
              opacity: disabled ? 0.45 : 1,
            }}
          >
            {busy ? (
              <ActivityIndicator size="small" color={palette.primaryForeground} />
            ) : (
              <Icon name={running ? "clock" : "arrow-up"} size={18} color={palette.primaryForeground} />
            )}
          </PressScale>
        </Animated.View>
      </View>
      {hint ? (
        <T variant="micro" tone={attachNote ? "destructive" : "faint"} style={{ paddingHorizontal: 4 }} accessibilityLiveRegion={attachNote ? "polite" : "none"}>
          {hint}
        </T>
      ) : null}
    </View>
  );
}
