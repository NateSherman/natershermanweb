import { useState, useRef, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import { config } from '../config'
import { findMentionPositions, findMentions, resolveSelection } from '../portfolio'
import { createPortfolioNavigator } from '../portfolioNavigator'
import './Chatbot.css'

const Chatbot = ({ portfolio, chapters, onShowPortfolio }) => {
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [conversationId, setConversationId] = useState(null)
  const [isVoiceActive, setIsVoiceActive] = useState(false)
  const [isVoiceConnecting, setIsVoiceConnecting] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const messagesEndRef = useRef(null)
  const peerConnectionRef = useRef(null)
  const dataChannelRef = useRef(null)
  const audioElementRef = useRef(null)
  const navigatorRef = useRef(null)
  // Realtime events arrive outside React's render cycle, so handlers read the latest props from here.
  const portfolioRef = useRef({})
  portfolioRef.current = { portfolio, chapters, onShowPortfolio }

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

      if (data.portfolioIds?.length > 0) onShowPortfolio(data.portfolioIds[0])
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

  const sendRealtimeEvent = event => {
    if (dataChannelRef.current?.readyState === 'open') dataChannelRef.current.send(JSON.stringify(event))
  }

  // The visitor naming a single job shows it, unless the agent is already walking through chapters.
  const showMentionedJob = transcript => {
    if (navigatorRef.current?.isBusy()) return
    const mentioned = findMentions(portfolioRef.current.portfolio, transcript ?? '')
    if (mentioned.length === 1) portfolioRef.current.onShowPortfolio(mentioned[0])
  }

  const handleRealtimeEvent = event => {
    try {
      const data = JSON.parse(event.data)
      navigatorRef.current?.handleEvent(data)
      if (data.type === 'session.created') {
        sendRealtimeEvent({ type: 'response.create' })
      } else if (data.type === 'conversation.item.input_audio_transcription.completed') {
        addVoiceMessage('user', data.transcript)
        showMentionedJob(data.transcript)
      } else if (data.type === 'response.output_audio_transcript.done') {
        addVoiceMessage('assistant', data.transcript)
      } else if (data.type === 'response.done' && data.response?.status === 'failed') {
        console.error('Realtime response failed:', data.response.status_details)
        setVoiceError('The voice service is busy. Please wait a moment and ask again.')
      } else if (data.type === 'error') {
        console.error('Realtime error:', data.error)
        // Harmless: the visitor spoke just as the next chapter was requested.
        if (data.error?.code !== 'conversation_already_has_active_response') {
          setVoiceError(data.error?.message || 'The voice interview encountered an error.')
        }
      } else if (data.type === 'input_audio_buffer.speech_started') {
        setVoiceError('')
      }
    } catch (error) {
      console.error('Error reading realtime event:', error)
    }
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
      peerConnection.onconnectionstatechange = () => {
        console.debug('Realtime peer connection state:', peerConnection.connectionState)
        if (peerConnection.connectionState === 'failed' || peerConnection.connectionState === 'disconnected') {
          setVoiceError(`Realtime connection ${peerConnection.connectionState}. Check the browser console and microphone permissions.`)
        }
      }
      peerConnection.oniceconnectionstatechange = () => {
        console.debug('Realtime ICE connection state:', peerConnection.iceConnectionState)
      }
      peerConnection.onicecandidateerror = event => {
        console.warn('Realtime ICE candidate error:', event.errorCode, event.errorText)
      }
      const audioElement = new Audio()
      audioElement.autoplay = true
      audioElement.setAttribute('playsinline', '')
      peerConnection.ontrack = event => {
        audioElement.srcObject = event.streams[0]
        audioElement.play().catch(error => console.warn('Remote audio playback was blocked:', error))
      }

      const microphoneStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      })
      document.body.appendChild(audioElement)
      audioElementRef.current = { element: audioElement, stream: microphoneStream }
      const microphoneTrack = microphoneStream.getAudioTracks()[0]
      if (!microphoneTrack) throw new Error('No microphone audio track was returned by the browser.')
      microphoneTrack.enabled = true
      microphoneTrack.onended = () => setVoiceError('The browser microphone track ended. Check microphone permissions and the selected input device.')
      console.debug('Realtime microphone track:', {
        enabled: microphoneTrack.enabled,
        muted: microphoneTrack.muted,
        readyState: microphoneTrack.readyState,
        settings: microphoneTrack.getSettings()
      })
      microphoneStream.getTracks().forEach(track => peerConnection.addTrack(track, microphoneStream))

      const dataChannel = peerConnection.createDataChannel('oai-events')
      dataChannelRef.current = dataChannel
      peerConnectionRef.current = peerConnection
      navigatorRef.current = createPortfolioNavigator({
        send: sendRealtimeEvent,
        show: id => portfolioRef.current.onShowPortfolio(id),
        resolve: id => resolveSelection(portfolioRef.current.chapters, id),
        findMentions: text => findMentionPositions(portfolioRef.current.portfolio, text)
      })
      dataChannel.addEventListener('message', handleRealtimeEvent)
      dataChannel.addEventListener('open', () => {
        console.debug('Realtime data channel opened')
      })
      dataChannel.addEventListener('close', () => {
        console.debug('Realtime data channel closed')
      })
      dataChannel.addEventListener('error', event => {
        console.error('Realtime data channel error:', event)
        setVoiceError('The realtime data channel failed. Check the browser console.')
      })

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
    navigatorRef.current?.stop()
    navigatorRef.current = null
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
            <button
              className="chatbot-send-button"
              type="submit"
              disabled={isLoading || !input.trim()}
              aria-label={isLoading ? 'Sending message' : 'Send message'}
              title={isLoading ? 'Sending message' : 'Send message'}
            >
              {isLoading ? (
                <span className="chatbot-send-loading" aria-hidden="true">…</span>
              ) : (
                <svg className="chatbot-send-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3.4 20.4 22 12 3.4 3.6 3 10l13 2-13 2 .4 6.4Z" />
                </svg>
              )}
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

