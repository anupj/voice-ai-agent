# Layercode Project Instructions

This is a Next.js voice AI application using Layercode for real-time voice infrastructure.

## Project Structure

- `/app/api/agent/route.ts` - Webhook endpoint that receives transcriptions from Layercode and returns SSE responses
- `/app/api/authorize/route.ts` - Endpoint to authorize sessions with Layercode
- `/app/ui/VoiceAgent.tsx` - React component using `@layercode/react-sdk`
- `layercode.config.json` - Agent configuration (prompt, welcome message)

## Key Environment Variables

```bash
NEXT_PUBLIC_LAYERCODE_AGENT_ID=  # Your agent ID
LAYERCODE_API_KEY=                # API key for backend requests
LAYERCODE_WEBHOOK_SECRET=         # For verifying webhook signatures
OPENAI_API_KEY=                   # Or your preferred LLM provider
```

## Development Workflow

1. **Local development**: Run `npm run dev`
2. **Expose webhook**: Use `cloudflared tunnel --url http://localhost:3000` or `npx @layercode/cli tunnel`
3. **Set webhook URL**: In Layercode dashboard, set webhook to `https://your-tunnel.com/api/agent`

## Webhook Flow

1. User speaks → Layercode transcribes
2. Layercode POSTs to `/api/agent` with:
   ```json
   {
     "type": "message",
     "text": "user transcript",
     "turn_id": "uuid",
     "session_id": "uuid",
     "conversation_id": "uuid"
   }
   ```
3. Backend responds with SSE stream:
   ```typescript
   stream.tts("text to speak");  // Converted to speech
   stream.data({ any: "json" }); // Sent to frontend
   stream.end();
   ```

## Key SDK Methods

### Backend (`@layercode/node-server-sdk`)
- `streamResponse(requestBody, async ({ stream }) => { ... })`
- `verifySignature({ payload, signature, secret })`
- `stream.tts(text)` - Send text to be spoken
- `stream.data(json)` - Send data to frontend
- `stream.end()` - Close stream

### Frontend (`@layercode/react-sdk`)
```typescript
const {
  status,                      // "connected" | "connecting" | "disconnected"
  triggerUserTurnStarted,      // For push-to-talk
  triggerUserTurnFinished,     // For push-to-talk
  sendClientResponseText,      // Send text message
  userAudioAmplitude,          // For visualizations
  agentAudioAmplitude          // For visualizations
} = useLayercodeAgent({
  agentId: process.env.NEXT_PUBLIC_LAYERCODE_AGENT_ID!,
  authorizeSessionEndpoint: "/api/authorize",
  onDataMessage: (data) => { /* handle stream.data() */ }
});
```

## Tool Calling

Use AI SDK's `tool()` function in `/api/agent/route.ts`:

```typescript
const myTool = tool({
  description: "Description for LLM",
  inputSchema: z.object({ param: z.string() }),
  execute: async ({ param }) => {
    stream.data({ status: "thinking" }); // Update UI
    const result = await doSomething(param);
    stream.data({ status: "done" });
    return result;
  }
});

// In streamText config:
tools: { myTool },
toolChoice: 'auto'
```

### Built-in Tools

This crisis support agent includes:
- **Grounding exercises**: `five_four_three_two_one_grounding`, `guide_breathing_exercise`
- **Safety assessment**: `assess_safety` (for suicide/self-harm risk)
- **Emergency services**: `find_emergency_service` (directions to nearest hospital/police)

See [EMERGENCY_SERVICES_FEATURE.md](./EMERGENCY_SERVICES_FEATURE.md) for details on the location/directions feature.

## Deployment

### Cloudflare Workers
```bash
npm run deploy  # Uses @opennextjs/cloudflare
```

### Vercel
1. Push to GitHub
2. Import in Vercel dashboard
3. Add environment variables
4. **Important**: Disable "Vercel Authentication" in project settings
5. Update webhook URL in Layercode dashboard

## Common Issues

- **Webhook not receiving requests**: Check tunnel is running and URL is correct in dashboard
- **401 errors on webhook**: Verify `LAYERCODE_WEBHOOK_SECRET` matches dashboard
- **No audio**: Check microphone permissions in browser
- **Vercel 405 errors**: Disable Vercel Authentication in deployment settings

## Documentation Links

- Full docs: https://docs.layercode.com
- Dashboard: https://dash.layercode.com
- CLI reference: https://docs.layercode.com/api-reference/cli
- REST API: https://docs.layercode.com/api-reference/rest-api
- Webhook API: https://docs.layercode.com/api-reference/webhook-sse-api
