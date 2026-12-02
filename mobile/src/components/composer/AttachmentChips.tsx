import React from "react";
import { Image, ScrollView, View } from "react-native";
import { attachmentTitle, attachmentType, describeAttachment, fmtBytes, PREVIEW_CHARS, type Attachment } from "@/lib/attachments";
import { useTheme } from "@/theme/ThemeContext";
import { fonts, radius, type } from "@/theme/tokens";
import { T } from "@/components/ui/AppText";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import { PressScale } from "@/components/motion";
import type { AttachmentList } from "./useAttachments";

/**
 * The chips a composer shows for what it holds (web: composer/Attachments.tsx AttachmentChips). A
 * picture is a 56 px tile of itself; everything else is a tonal card of the same height: a small
 * page glyph (the first lines of a text, the type word otherwise), the name and one line of facts.
 * Tap opens the preview; × removes.
 */
export function AttachmentChips({ list }: { list: AttachmentList }) {
  const { palette } = useTheme();
  if (list.items.length === 0 && list.pending === 0) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 8, paddingVertical: 2, paddingRight: 8 }}>
      {list.items.map((a) => (
        <View key={a.id} style={{ height: 56 }}>
          {a.kind === "image" ? (
            <PressScale onPress={() => list.setPreview(a)} accessibilityRole="button" accessibilityLabel={`Preview ${a.name}`}>
              <Image source={{ uri: a.dataUrl }} accessibilityIgnoresInvertColors style={{ width: 56, height: 56, borderRadius: radius.lg, backgroundColor: palette.muted }} />
            </PressScale>
          ) : (
            <PressScale
              onPress={() => list.setPreview(a)}
              accessibilityRole="button"
              accessibilityLabel={`Preview ${attachmentTitle(a)} — ${describeAttachment(a)}`}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                height: 56,
                width: 196,
                paddingLeft: 8,
                paddingRight: 26,
                borderRadius: radius.lg,
                backgroundColor: pressed ? palette.accent : palette.muted,
              })}
            >
              <PageGlyph a={a} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <T variant="meta" weight="medium" numberOfLines={1}>
                  {attachmentTitle(a)}
                </T>
                <T variant="micro" tone="muted" tnum numberOfLines={1}>
                  {describeAttachment(a)}
                </T>
              </View>
            </PressScale>
          )}
          <PressScale
            onPress={() => list.remove(a.id)}
            hitSlop={8}
            scaleTo={0.85}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${attachmentTitle(a)}`}
            style={{
              position: "absolute",
              top: 4,
              right: 4,
              width: 18,
              height: 18,
              borderRadius: 9,
              backgroundColor: palette.foreground,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="x" size={10} color={palette.background} />
          </PressScale>
        </View>
      ))}
      {list.pending > 0 ? (
        <View style={{ height: 56, width: 56, borderRadius: radius.lg, backgroundColor: palette.muted, alignItems: "center", justifyContent: "center" }} accessibilityLabel="Reading a file">
          <T variant="micro" tone="faint" tnum>
            …
          </T>
        </View>
      ) : null}
    </ScrollView>
  );
}

/**
 * A 30×38 sheet of paper. For a text it carries the first lines at 4 px — not to be read, to say
 * "this is the document you pasted" at a glance; for anything else the type word in mono.
 */
function PageGlyph({ a }: { a: Attachment }) {
  const { palette } = useTheme();
  const head = a.kind === "text" && a.text ? a.text.replace(/\t/g, "  ").split("\n").slice(0, 7).join("\n") : null;
  return (
    <View
      style={{
        width: 30,
        height: 38,
        borderRadius: 4,
        backgroundColor: palette.card,
        borderWidth: 1,
        borderColor: palette.border,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {head !== null ? (
        <T style={{ position: "absolute", top: 3, left: 3, right: 0, fontFamily: fonts.mono, fontSize: 4, lineHeight: 6, color: palette.mutedForeground }} numberOfLines={6}>
          {head}
        </T>
      ) : (
        <T style={{ fontFamily: fonts.mono, fontSize: 8, lineHeight: 10, color: palette.mutedForeground }} weight="semibold">
          {attachmentType(a).slice(0, 4)}
        </T>
      )}
    </View>
  );
}

/**
 * The preview sheet. A picture fills the width; a text scrolls in mono (the head only past
 * 200 KB, the whole file is still sent); a PDF or any other binary says what happens to it. A
 * pasted passage can be put back into the message from here; anything can be removed.
 */
export function AttachmentPreview({ list }: { list: AttachmentList }) {
  const { palette } = useTheme();
  const a = list.preview;
  // The last previewed item stays mounted through the sheet's exit so the content does not vanish
  // a frame before the panel does.
  const last = React.useRef<Attachment | null>(null);
  if (a) last.current = a;
  const doc = a ?? last.current;
  if (!doc) return null;
  const text = doc.text ?? "";
  const cut = text.length > PREVIEW_CHARS;
  const shown = cut ? text.slice(0, PREVIEW_CHARS) : text;
  return (
    <Sheet visible={!!a} onClose={() => list.setPreview(null)} title={attachmentTitle(doc)}>
      <View style={{ gap: 12, paddingBottom: 8 }}>
        <T variant="micro" tone="muted" tnum>
          {describeAttachment(doc)}
          {doc.pasted ? " · from the clipboard" : ""}
          {doc.name !== attachmentTitle(doc) ? ` · ${doc.name}` : ""}
        </T>
        {doc.kind === "image" ? (
          <Image source={{ uri: doc.dataUrl }} resizeMode="contain" accessibilityIgnoresInvertColors accessibilityLabel={doc.name} style={{ width: "100%", height: 320, borderRadius: radius.xl, backgroundColor: palette.muted }} />
        ) : doc.kind === "text" ? (
          <View style={{ borderRadius: radius.xl, backgroundColor: palette.muted, overflow: "hidden" }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 360 }}>
              <T style={{ fontFamily: fonts.mono, fontSize: type.meta.fontSize, lineHeight: type.meta.lineHeight * 1.15, padding: 12 }} selectable>
                {shown}
              </T>
            </ScrollView>
            {cut ? (
              <T variant="micro" tone="muted" style={{ paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: palette.border }}>
                Showing the first {fmtBytes(PREVIEW_CHARS)} of {fmtBytes(doc.size)}. The whole file is sent.
              </T>
            ) : null}
          </View>
        ) : (
          <View style={{ borderRadius: radius.xl, backgroundColor: palette.muted, paddingVertical: 28, paddingHorizontal: 20, alignItems: "center", gap: 10 }}>
            <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: palette.card, alignItems: "center", justifyContent: "center" }}>
              <Icon name={doc.kind === "pdf" ? "file-text" : "paperclip"} size={18} color={palette.mutedForeground} />
            </View>
            <T variant="meta" tone="muted" style={{ textAlign: "center", maxWidth: 280 }}>
              {doc.kind === "pdf" ? "The agent reads it page by page with its Read tool." : "The agent can open it in the sandbox with its tools."}
            </T>
          </View>
        )}
        <T variant="micro" tone="faint">
          Sent to the sandbox as a file the agent opens with its Read tool.
        </T>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          {doc.pasted ? <Button small variant="ghost" title="Put back as text" onPress={() => list.insertAsText(doc)} /> : null}
          <Button small variant="destructive" title="Remove" onPress={() => list.remove(doc.id)} />
        </View>
      </View>
    </Sheet>
  );
}
