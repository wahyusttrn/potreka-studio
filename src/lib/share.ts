/** Can this device hand files to the native share sheet ("Save to Photos" on phones)? */
export const canShareFiles = (() => {
  try {
    return !!navigator.canShare?.({ files: [new File([''], 'x.jpg', { type: 'image/jpeg' })] })
  } catch {
    return false
  }
})()

/**
 * Phones/tablets: single photos go through the share sheet too, whose "Save Image" puts them in
 * Photos (a download link lands in Files on iPhone). Computers keep a plain download.
 */
export const shareSingles = canShareFiles && matchMedia('(pointer: coarse)').matches
