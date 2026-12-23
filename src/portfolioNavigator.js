// Keeps the portfolio on screen in step with the voice agent.
//
// The model asks for one or more chapters with a single show_portfolio call. The first chapter is
// shown and narrated; each following one is shown only after the audio for the previous one has
// finished playing. The model generates speech faster than it plays, so "response finished" is not
// enough: output_audio_buffer.stopped is what says the visitor has heard it.

const MS_PER_CHARACTER = 100 // Slower than normal speech; only used if the stopped event never arrives.
const AUDIO_GRACE_MS = 3000

export function createPortfolioNavigator({ send, show, resolve, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let queue = []
  let pendingCalls = []
  let responseActive = false
  let visitorSpeaking = false
  let heardAudio = false
  let audioStopped = false
  let responseId = null
  let playingId = null // Response whose audio is playing; can be an earlier one than responseId.
  let transcriptLength = 0
  let timer = null

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }

  const answerCall = (callId, output) => send({
    type: 'conversation.item.create',
    item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(output) }
  })

  // The chapter order is already decided, so the model must not call the tool again mid-walkthrough.
  const narrate = () => {
    responseActive = true
    send({ type: 'response.create', response: { tool_choice: 'none' } })
  }

  const instruction = chapter => queue.length > 0
    ? `Now on screen: ${chapter.name}. Discuss only this chapter, then stop without asking a question.`
    : `Now on screen: ${chapter.name}. Discuss only this chapter.`

  const declineCalls = () => {
    pendingCalls.forEach(call => answerCall(call.call_id, { shown: false, reason: 'The visitor interrupted.' }))
    pendingCalls = []
  }

  const isAudioPending = () => playingId !== null || (heardAudio && !audioStopped)

  const advance = () => {
    stopTimer()
    if (responseActive || visitorSpeaking || isAudioPending()) return

    if (pendingCalls.length > 0) {
      const calls = pendingCalls
      pendingCalls = []
      const ids = [...new Set(calls.flatMap(call => readIds(call.arguments)))]
      const chapters = ids.map(id => resolve(id)).filter(Boolean)
      const first = chapters.shift()
      queue = chapters
      if (first) show(first.id)
      const output = first
        ? { shown: first.id, instruction: instruction(first) }
        : { shown: false, reason: 'Unknown chapter id. Answer without the screen.' }
      calls.forEach(call => answerCall(call.call_id, output))
      narrate()
    } else if (queue.length > 0) {
      const next = queue.shift()
      show(next.id)
      send({
        type: 'conversation.item.create',
        item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: instruction(next) }] }
      })
      narrate()
    }
  }

  const handleEvent = event => {
    switch (event.type) {
      case 'response.created':
        stopTimer()
        responseId = event.response?.id ?? null
        responseActive = true
        visitorSpeaking = false
        heardAudio = false
        audioStopped = false
        transcriptLength = 0
        break
      case 'output_audio_buffer.started':
        playingId = event.response_id ?? responseId
        if (playingId === responseId) heardAudio = true
        break
      case 'response.output_audio_transcript.delta':
        heardAudio = true
        transcriptLength += event.delta?.length ?? 0
        break
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared':
        if ((event.response_id ?? responseId) === responseId) audioStopped = true
        if ((event.response_id ?? playingId) === playingId) playingId = null
        advance()
        break
      case 'input_audio_buffer.speech_started':
        // The visitor takes over: drop the rest of the walkthrough and let the model answer them.
        visitorSpeaking = true
        queue = []
        stopTimer()
        declineCalls()
        break
      case 'response.done': {
        responseActive = false
        pendingCalls = (event.response?.output ?? [])
          .filter(item => item.type === 'function_call' && item.status !== 'incomplete')
        if (visitorSpeaking || event.response?.status !== 'completed') {
          queue = []
          declineCalls()
        } else if (isAudioPending()) {
          timer = setTimer(() => {
            audioStopped = true
            playingId = null
            advance()
          }, transcriptLength * MS_PER_CHARACTER + AUDIO_GRACE_MS)
        } else {
          advance()
        }
        break
      }
    }
  }

  return {
    handleEvent,
    isBusy: () => queue.length > 0 || pendingCalls.length > 0,
    stop: () => {
      stopTimer()
      queue = []
      pendingCalls = []
    }
  }
}

function readIds(rawArguments) {
  try {
    const { ids } = JSON.parse(rawArguments || '{}')
    return Array.isArray(ids) ? ids : []
  } catch {
    return []
  }
}
