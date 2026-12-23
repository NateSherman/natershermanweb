// Keeps the portfolio on screen in step with the voice agent.
//
// The model asks for one or more chapters with a single show_portfolio call. The first chapter is
// shown and narrated; each following one is shown only after the audio for the previous one has
// finished playing. The model generates speech faster than it plays, so "response finished" is not
// enough: output_audio_buffer.stopped is what says the visitor has heard it.

const MS_PER_CHARACTER = 100 // Slower than normal speech; only used if the stopped event never arrives.
const AUDIO_GRACE_MS = 3000
const SPOKEN_MS_PER_CHARACTER = 68 // Measured average, used to time tab changes within one reply.

export function createPortfolioNavigator({ send, show, resolve, findMentions = () => [], now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let queue = []
  let pendingCalls = []
  let responseActive = false
  let visitorSpeaking = false
  let heardAudio = false
  let audioStopped = false
  let responseId = null
  let playingId = null // Response whose audio is playing; can be an earlier one than responseId.
  let transcript = ''
  let timer = null
  let current = null // Chapter being narrated.
  let interrupted = null // Chapter that was cut off, so it can be picked up mid-way.
  let followed = 0 // Company mentions of this reply already scheduled.
  let audioStartedAt = null
  let mentionTimers = []

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer)
    timer = null
  }

  const stopFollowing = () => {
    mentionTimers.forEach(clearTimer)
    mentionTimers = []
  }

  // Backstop for replies that discuss jobs without calling the tool: the transcript arrives well
  // ahead of the audio, so estimate when each company name will be heard and switch then.
  const followSpeech = () => {
    if (current || audioStartedAt === null) return
    const mentions = findMentions(transcript)
    for (const { id, index } of mentions.slice(followed)) {
      const wait = Math.max(0, audioStartedAt + index * SPOKEN_MS_PER_CHARACTER - now())
      mentionTimers.push(setTimer(() => show(id), wait))
    }
    followed = Math.max(followed, mentions.length)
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

  const begin = chapter => {
    const resuming = interrupted === chapter.id
    interrupted = null
    current = chapter
    show(chapter.id)
    return `Now on screen: ${chapter.name}. Discuss only this chapter`
      + (resuming ? '. You were cut off part-way through it, so pick up where you stopped' : '')
      + (queue.length > 0 ? ', then stop without asking a question.' : '.')
  }

  // The model hears the audio, so it can tell a real question from a cough. It needs to know what
  // was left, or it carries on from memory while the screen stays behind.
  const noteInterruption = () => {
    if (!current || queue.length === 0) return
    interrupted = current.id
    const ids = [current, ...queue].map(chapter => chapter.id)
    sendNote(`Your career walkthrough was interrupted during "${current.name}". Still to cover, in order: ${ids.join(', ')}. `
      + 'If the visitor asks something, answer that. If you heard only noise, or they want you to go on, '
      + `call show_portfolio with exactly those ids and say nothing first.`)
  }

  const sendNote = text => send({
    type: 'conversation.item.create',
    item: { type: 'message', role: 'system', content: [{ type: 'input_text', text }] }
  })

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
      const output = first
        ? { shown: first.id, instruction: begin(first) }
        : { shown: false, reason: 'Unknown chapter id. Answer without the screen.' }
      calls.forEach(call => answerCall(call.call_id, output))
      narrate()
    } else if (queue.length > 0) {
      const next = queue.shift()
      sendNote(begin(next))
      narrate()
    } else {
      current = null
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
        transcript = ''
        followed = 0
        audioStartedAt = null
        stopFollowing()
        break
      case 'output_audio_buffer.started':
        playingId = event.response_id ?? responseId
        if (playingId === responseId) {
          heardAudio = true
          audioStartedAt = now()
          followSpeech()
        }
        break
      case 'response.output_audio_transcript.delta':
        heardAudio = true
        transcript += event.delta ?? ''
        followSpeech()
        break
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared':
        if (event.type.endsWith('cleared')) stopFollowing()
        if ((event.response_id ?? responseId) === responseId) audioStopped = true
        if ((event.response_id ?? playingId) === playingId) playingId = null
        advance()
        break
      case 'input_audio_buffer.speech_started':
        // The visitor takes over: drop the rest of the walkthrough and let the model answer them.
        visitorSpeaking = true
        noteInterruption()
        current = null
        queue = []
        stopTimer()
        stopFollowing()
        declineCalls()
        break
      case 'response.done': {
        responseActive = false
        pendingCalls = (event.response?.output ?? [])
          .filter(item => item.type === 'function_call' && item.status !== 'incomplete')
        if (pendingCalls.length > 0) stopFollowing()
        if (visitorSpeaking || event.response?.status !== 'completed') {
          queue = []
          declineCalls()
        } else if (isAudioPending()) {
          timer = setTimer(() => {
            audioStopped = true
            playingId = null
            advance()
          }, transcript.length * MS_PER_CHARACTER + AUDIO_GRACE_MS)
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
      stopFollowing()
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
