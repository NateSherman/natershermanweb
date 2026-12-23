import { useState, useRef, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import { config } from '../config'
import './Chatbot.css'

const Chatbot = () => {
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [conversationId, setConversationId] = useState('1')
  const [isVoiceActive, setIsVoiceActive] = useState(false)
  const [isVoiceConnecting, setIsVoiceConnecting] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const messagesEndRef = useRef(null)
  const peerConnectionRef = useRef(null)
  const dataChannelRef = useRef(null)
  const audioElementRef = useRef(null)
  const audioContextRef = useRef(null)
  const audioAnalyserRef = useRef(null)
  const audioMonitorFrameRef = useRef(null)
  const audioWasSilentRef = useRef(true)
  const responseHasTranscriptRef = useRef(false)

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => () => stopVoiceInterview(), [])

  const sendMessage = async (e) => {
    e.preventDefault()
    if (!input.trim() || isLoading) return

    const userMessage = input.trim()
    setInput('')
    setIsLoading(true)

    // Add user message to chat
    setMessages(prev => [...prev, { role: 'user', content: userMessage }])

    try {
      const response = await fetch(`${config.interviewApiBaseUrl}/Interview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: userMessage, conversationId })
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data.message || 'The interview service is unavailable.')
      }

      // Update conversationId if we got a new one
      if (data.conversationId && data.conversationId !== conversationId) {
        setConversationId(data.conversationId)
      }

      // Add bot response to chat
      setMessages(prev => [...prev, { role: 'assistant', content: data.response }])
    } catch (error) {
      console.error('Error sending message:', error)
      setMessages(prev => [...prev, { 
        role: 'assistant', 
        content: 'Sorry, I encountered an error. Please try again.' 
      }])
    } finally {
      setIsLoading(false)
    }
  }

  const addVoiceMessage = (role, content) => {
    if (!content?.trim()) return
    const transcript = content.trim()
    setMessages(prev => [...prev, { role, content: transcript }])
  }

  const publishLiveTranscript = () => {}

  const handleRealtimeEvent = (event) => {
    try {
      const data = JSON.parse(event.data)
      if (data.type === 'session.updated') {
        dataChannelRef.current?.send(JSON.stringify({
          type: 'response.create'
        }))
      } else if (data.type === 'response.created') {
        responseHasTranscriptRef.current = false
      } else if (data.type === 'conversation.item.input_audio_transcription.delta' || data.type === 'input_audio_transcription.delta') {
        publishLiveTranscript(data.delta || data.transcript)
      } else if (data.type === 'conversation.item.input_audio_transcription.completed') {
        addVoiceMessage('user', data.transcript)
      } else if (data.type === 'response.audio_transcript.delta') {
        responseHasTranscriptRef.current = true
        publishLiveTranscript(data.delta)
      } else if (data.type === 'response.audio_transcript.done') {
        addVoiceMessage('assistant', data.transcript)
      } else if (data.type === 'error') {
        setVoiceError(data.error?.message || 'The voice interview encountered an error.')
      } else if (data.type === 'input_audio_buffer.speech_started') {
        setVoiceError('')
      } else if (data.type === 'input_audio_buffer.speech_stopped') {
        setVoiceError('')
      }
    } catch (error) {
      console.error('Error reading realtime event:', error)
    }
  }

  function monitorRemoteAudio(stream) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    if (!AudioContextClass) return

    const audioContext = new AudioContextClass()
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 1024
    const source = audioContext.createMediaStreamSource(stream)
    source.connect(analyser)
    audioContextRef.current = audioContext
    audioAnalyserRef.current = analyser

    const samples = new Uint8Array(analyser.fftSize)
    const detectSpeechOnset = () => {
      const currentAnalyser = audioAnalyserRef.current
      if (!currentAnalyser) return

      currentAnalyser.getByteTimeDomainData(samples)
      let energy = 0
      for (const sample of samples) {
        const normalized = (sample - 128) / 128
        energy += normalized * normalized
      }
      const isSpeech = Math.sqrt(energy / samples.length) > 0.015
      if (isSpeech && audioWasSilentRef.current) {
      }
      audioWasSilentRef.current = !isSpeech
      audioMonitorFrameRef.current = requestAnimationFrame(detectSpeechOnset)
    }
    audioMonitorFrameRef.current = requestAnimationFrame(detectSpeechOnset)
  }

  const startVoiceInterview = async () => {
    if (isVoiceActive || isVoiceConnecting) return
    setVoiceError('')
    setIsVoiceConnecting(true)

    try {
      if (!config.realtimeApiBaseUrl) {
        throw new Error('Realtime voice API configuration is missing. Check the local .env file.')
      }

      const tokenResponse = await fetch(`${config.realtimeApiBaseUrl}/Realtime/client-secret`, {
        method: 'POST'
      })
      if (!tokenResponse.ok) {
        const error = await tokenResponse.json().catch(() => ({}))
        throw new Error(error.message || error.detail || 'Unable to create a realtime client session.')
      }
      const { clientSecret, endpoint, deployment } = await tokenResponse.json()
      if (!clientSecret || !endpoint || !deployment) {
        throw new Error('The realtime voice API returned incomplete connection details.')
      }

      const peerConnection = new RTCPeerConnection()
      const audioElement = new Audio()
      audioElement.autoplay = true
      audioElement.setAttribute('playsinline', '')
      document.body.appendChild(audioElement)
      peerConnection.ontrack = event => {
        audioElement.srcObject = event.streams[0]
        monitorRemoteAudio(event.streams[0])
        audioElement.play().catch(error => console.warn('Remote audio playback was blocked:', error))
      }

      const microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true })
      microphoneStream.getTracks().forEach(track => peerConnection.addTrack(track, microphoneStream))

      const dataChannel = peerConnection.createDataChannel('oai-events')
      dataChannelRef.current = dataChannel
      peerConnectionRef.current = peerConnection
      dataChannel.addEventListener('message', handleRealtimeEvent)

      const offer = await peerConnection.createOffer()
      await peerConnection.setLocalDescription(offer)
      const sdpResponse = await fetch(
        `${endpoint.replace(/\/$/, '')}/openai/v1/realtime/calls?model=${encodeURIComponent(deployment)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${clientSecret}`,
            'Content-Type': 'application/sdp'
          },
          body: offer.sdp
        }
      )
      if (!sdpResponse.ok) throw new Error('Unable to connect to the realtime voice service.')
      await peerConnection.setRemoteDescription({ type: 'answer', sdp: await sdpResponse.text() })

      audioElementRef.current = { element: audioElement, stream: microphoneStream }
      setIsVoiceActive(true)
    } catch (error) {
      console.error('Error starting voice interview:', error)
      setVoiceError(error.message || 'Unable to start the voice interview.')
      stopVoiceInterview()
    } finally {
      setIsVoiceConnecting(false)
    }
  }

  function stopVoiceInterview() {
    if (audioMonitorFrameRef.current) cancelAnimationFrame(audioMonitorFrameRef.current)
    audioContextRef.current?.close()
    dataChannelRef.current?.close()
    peerConnectionRef.current?.getSenders().forEach(sender => sender.track?.stop())
    peerConnectionRef.current?.close()
    audioElementRef.current?.stream?.getTracks().forEach(track => track.stop())
    if (audioElementRef.current?.element) {
      audioElementRef.current.element.srcObject = null
      audioElementRef.current.element.remove()
    }
    dataChannelRef.current = null
    peerConnectionRef.current = null
    audioElementRef.current = null
    audioContextRef.current = null
    audioAnalyserRef.current = null
    audioMonitorFrameRef.current = null
    audioWasSilentRef.current = true
    setIsVoiceActive(false)
    setIsVoiceConnecting(false)
  }

  return (
    <div className="chatbot">
      <div className="chatbot-header">
        <div className="chatbot-brand">
          <span className="chatbot-orb" aria-hidden="true" />
          <div>
            <h3>Interview assistant</h3>
            <p className="chatbot-subtitle">Start a voice conversation or type a question.</p>
          </div>
        </div>
        <div className="voice-controls">
          {!isVoiceActive ? (
            <button type="button" className="voice-button" onClick={startVoiceInterview} disabled={isVoiceConnecting}>
              {isVoiceConnecting ? 'Connecting…' : 'Start voice'}
            </button>
          ) : (
            <button type="button" className="voice-button voice-button-stop" onClick={stopVoiceInterview}>
              Stop voice
            </button>
          )}
          {isVoiceActive && <span className="voice-status"><span className="voice-status-dot" />Listening</span>}
          {voiceError && <span className="voice-error">{voiceError}</span>}
        </div>
        {!isVoiceActive && (
          <form className="chatbot-input-form" onSubmit={sendMessage}>
            <input
              className="chatbot-input"
              type="text"
              value={input}
              onChange={event => setInput(event.target.value)}
              placeholder="Or type a question…"
              disabled={isLoading || isVoiceConnecting}
              aria-label="Ask a question"
            />
            <button className="chatbot-send-button" type="submit" disabled={isLoading || !input.trim()}>
              {isLoading ? '…' : 'Ask'}
            </button>
          </form>
        )}
      </div>
      <div className="chatbot-messages" aria-live="polite">
        {messages.length === 0 && (
          <p className="chatbot-prompt">{isVoiceActive ? 'Speak naturally to continue the conversation.' : 'Start with voice or type a question above.'}</p>
        )}
        {messages.slice(-1).map((message, index) => (
          <div key={index} className={`message ${message.role}`}>
            <div className="message-content">
              {message.role === 'assistant' ? (
                <ReactMarkdown>{message.content}</ReactMarkdown>
              ) : (
                message.content
              )}
            </div>
          </div>
        ))}
        {isLoading && (
          <div className="message assistant">
            <div className="message-content">
              <span className="typing-indicator">...</span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>
    </div>
  )
}

export default Chatbot

