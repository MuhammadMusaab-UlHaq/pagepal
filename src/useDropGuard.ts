import { useEffect, useEffectEvent, useRef, useState } from 'react'

const DROP_MESSAGE_MS = 4000

export function isFileDrag(dataTransfer: { types: ArrayLike<string> } | null | undefined): boolean {
  return dataTransfer !== null && dataTransfer !== undefined && Array.from(dataTransfer.types).includes('Files')
}

/** Prevents files dropped outside the Library from navigating away or being added accidentally. */
export function useDropGuard(): string {
  const [message, setMessage] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const announceDrop = useEffectEvent(() => {
    setMessage('Return to Library to add a PDF or EPUB')
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      setMessage('')
    }, DROP_MESSAGE_MS)
  })

  useEffect(() => {
    let fileDragDepth = 0
    const dragenter = (event: DragEvent) => {
      if (!isFileDrag(event.dataTransfer)) return
      fileDragDepth += 1
    }
    const dragover = (event: DragEvent) => {
      if (!isFileDrag(event.dataTransfer)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
    }
    const dragleave = (event: DragEvent) => {
      if (!isFileDrag(event.dataTransfer)) return
      fileDragDepth = event.relatedTarget === null ? 0 : Math.max(0, fileDragDepth - 1)
    }
    const drop = (event: DragEvent) => {
      if (!isFileDrag(event.dataTransfer)) return
      event.preventDefault()
      fileDragDepth = 0
      announceDrop()
    }

    window.addEventListener('dragenter', dragenter)
    window.addEventListener('dragover', dragover)
    window.addEventListener('dragleave', dragleave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', dragenter)
      window.removeEventListener('dragover', dragover)
      window.removeEventListener('dragleave', dragleave)
      window.removeEventListener('drop', drop)
      if (timer.current !== null) clearTimeout(timer.current)
    }
  }, [])

  return message
}
