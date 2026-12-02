import React from "react";
import { View } from "react-native";
import { useTheme } from "@/theme/ThemeContext";
import { radius } from "@/theme/tokens";
import { T } from "@/components/ui/AppText";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import { haptic, PressScale } from "@/components/motion";
import type { AttachmentList } from "./useAttachments";

/** The one line the + menu and the attach sheet share (web: ATTACH_LABEL / ATTACH_HINT). */
export const ATTACH_LABEL = "Attach a file";
export const ATTACH_HINT = "PDF, text, a document — anything the agent should read";

export function MenuRow({ icon, label, hint, onPress }: { icon: IconName; label: string; hint: string; onPress: () => void }) {
  const { palette } = useTheme();
  return (
    <PressScale
      onPress={() => {
        haptic("selection");
        onPress();
      }}
      accessibilityRole="menuitem"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 10,
        paddingVertical: 12,
        borderRadius: radius.lg,
        backgroundColor: pressed ? palette.accent : "transparent",
      })}
    >
      <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: palette.muted, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} size={14} color={palette.mutedForeground} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T variant="body" weight="medium">
          {label}
        </T>
        <T variant="micro" tone="muted">
          {hint}
        </T>
      </View>
      <Icon name="chevron-right" size={14} color={palette.faint} />
    </PressScale>
  );
}

/**
 * The three ways a file reaches a message on a phone: the system file picker, the photo library,
 * the camera. Each row closes the sheet first — the system UI takes the screen — and hands the
 * pick to the attachment list, which reads, sizes and names it.
 */
export function AttachRows({ list, onClose }: { list: AttachmentList; onClose: () => void }) {
  return (
    <>
      <MenuRow
        icon="paperclip"
        label={ATTACH_LABEL}
        hint={ATTACH_HINT}
        onPress={() => {
          onClose();
          void list.pickDocuments();
        }}
      />
      <MenuRow
        icon="image"
        label="Add an image"
        hint="A screenshot, a whiteboard, a bug"
        onPress={() => {
          onClose();
          void list.pickImages(false);
        }}
      />
      <MenuRow
        icon="camera"
        label="Take a photo"
        hint="Photograph it and send it along"
        onPress={() => {
          onClose();
          void list.pickImages(true);
        }}
      />
    </>
  );
}

/** The thread composer's paperclip sheet: the attach rows and nothing else. */
export function AttachSheet({ visible, onClose, list }: { visible: boolean; onClose: () => void; list: AttachmentList }) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Attach to the message">
      <View style={{ gap: 2, paddingBottom: 8 }}>
        <AttachRows list={list} onClose={onClose} />
      </View>
    </Sheet>
  );
}
