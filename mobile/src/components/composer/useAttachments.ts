import { useCallback, useRef, useState } from "react";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { imageAttachment, MAX_ATTACHMENTS, pastedTextAttachment, pickedToAttachment, type Attachment } from "@/lib/attachments";
import { animateLayout } from "@/components/motion";

/**
 * The attachments a composer holds (web: composer/Attachments.tsx useAttachments). Shared by the
 * thread composer and the Hub's composer. Three sources: the system file picker (any document),
 * the photo library or camera (pictures), and a long passage pasted into the text, which becomes
 * a "Pasted text" chip instead of filling the box. A chip opens a preview; × removes it; a pasted
 * chip can be put back into the text from its preview.
 *
 * Errors are reported through `onError` (the composer's caption line); the phone has no toast host
 * for the composer's own mistakes.
 */
export function useAttachments(opts: { onError: (message: string) => void; onInsertText?: (text: string) => void; initial?: Attachment[] }) {
  const [items, setItems] = useState<Attachment[]>(() => opts.initial ?? []);
  const [preview, setPreview] = useState<Attachment | null>(null);
  // Files still being read: a send racing them would silently drop the file.
  const [pending, setPending] = useState(0);
  const pendingRef = useRef(0);
  const pasteSeq = useRef(0);
  const photoSeq = useRef(0);
  const onError = useRef(opts.onError);
  onError.current = opts.onError;
  const onInsertText = useRef(opts.onInsertText);
  onInsertText.current = opts.onInsertText;

  const push = useCallback((a: Attachment) => {
    animateLayout();
    setItems((prev) => {
      if (prev.length >= MAX_ATTACHMENTS) {
        onError.current(`Up to ${MAX_ATTACHMENTS} attachments per message`);
        return prev;
      }
      return [...prev, a];
    });
  }, []);

  const beginRead = () => {
    pendingRef.current++;
    setPending((n) => n + 1);
  };
  const endRead = () => {
    pendingRef.current--;
    setPending((n) => n - 1);
  };

  /** The system document picker: any file, several at once. */
  const pickDocuments = useCallback(async () => {
    let res: DocumentPicker.DocumentPickerResult;
    try {
      res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    } catch (e) {
      onError.current(`Couldn't open the file picker — ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (res.canceled) return;
    for (const asset of res.assets) {
      beginRead();
      pickedToAttachment(asset)
        .then((r) => {
          if (r.ok) push(r.attachment);
          else onError.current(r.reason);
        })
        .catch((e) => onError.current(`Could not read ${asset.name || "that file"} — ${e instanceof Error ? e.message : String(e)}`))
        .finally(endRead);
    }
  }, [push]);

  /** The photo library (several at once) or the camera (one shot). */
  const pickImages = useCallback(
    async (camera: boolean) => {
      let res: ImagePicker.ImagePickerResult;
      try {
        if (camera) {
          // The camera needs a runtime grant; without asking first the launch rejected silently.
          if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) {
            onError.current("Camera access is off for this app — allow it in system Settings to take a photo.");
            return;
          }
          res = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7, base64: true });
        } else {
          res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7, base64: true, allowsMultipleSelection: true, selectionLimit: MAX_ATTACHMENTS });
        }
      } catch (e) {
        onError.current(`Couldn't open the ${camera ? "camera" : "photo library"} — ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      if (res.canceled) return;
      for (const asset of res.assets) {
        if (!asset.base64) continue;
        photoSeq.current++;
        const r = imageAttachment({ base64: asset.base64, mimeType: asset.mimeType, fileName: asset.fileName }, photoSeq.current);
        if (r.ok) push(r.attachment);
        else onError.current(r.reason);
      }
    },
    [push],
  );

  /** A long passage from the clipboard, attached as `pasted-N.<ext>`. */
  const addPasted = useCallback(
    (text: string) => {
      pasteSeq.current++;
      push(pastedTextAttachment(text, pasteSeq.current));
    },
    [push],
  );

  const remove = useCallback((id: string) => {
    animateLayout();
    setItems((prev) => prev.filter((a) => a.id !== id));
    setPreview((p) => (p?.id === id ? null : p));
  }, []);

  /** The pasted passage goes back into the text, and the chip goes. */
  const insertAsText = useCallback(
    (a: Attachment) => {
      if (a.text === undefined) return;
      onInsertText.current?.(a.text);
      remove(a.id);
    },
    [remove],
  );

  const reset = useCallback((next: Attachment[] = []) => {
    setItems(next);
    setPreview(null);
  }, []);

  return { items, reset, pickDocuments, pickImages, addPasted, remove, insertAsText, preview, setPreview, pending, pendingRef };
}

export type AttachmentList = ReturnType<typeof useAttachments>;
