export const dynamic = 'force-dynamic';

import { openai } from '@ai-sdk/openai';
import { streamText, ModelMessage, tool, stepCountIs } from 'ai';
import z from 'zod';
import { streamResponse, verifySignature } from '@layercode/node-server-sdk';
import { prettyPrintMsgs } from '@/app/utils/msgs';
import config from '@/layercode.config.json';
import {
  geocodeLocation,
  findNearestEmergencyService,
  getDirections,
  formatVerbalDirections,
  formatDetailedDirections
} from '@/app/utils/emergency-services';

export type MessageWithTurnId = ModelMessage & { turn_id: string };
type WebhookRequest = {
  conversation_id: string;
  text: string;
  turn_id: string;
  interruption_context?: {
    previous_turn_interrupted: boolean;
    words_heard: number;
    text_heard: string;
    assistant_turn_id?: string;
  };
  type: 'message' | 'session.start' | 'session.update' | 'session.end';
};

const SYSTEM_PROMPT = config.prompt;
const WELCOME_MESSAGE = config.welcome_message;

// In production we recommend fast datastore like Redis or Cloudflare D1 for storing conversation history
// Here we use a simple in-memory object for demo purposes
const conversations = {} as Record<string, MessageWithTurnId[]>;

// Store recent directions for follow-up requests
const conversationDirections = {} as Record<
  string,
  {
    steps: any[];
    destination: string;
  }
>;

export const POST = async (request: Request) => {
  const requestBody = (await request.json()) as WebhookRequest;
  console.log('Webhook received from Layercode', requestBody);

  // Verify this webhook request is from Layercode
  const signature = request.headers.get('layercode-signature') || '';
  const secret = process.env.LAYERCODE_WEBHOOK_SECRET || '';
  const isValid = verifySignature({
    payload: JSON.stringify(requestBody),
    signature,
    secret
  });
  if (!isValid) return new Response('Invalid layercode-signature', { status: 401 });

  const { conversation_id, text: userText, turn_id, type, interruption_context } = requestBody;

  // If this is a new conversation, create a new array to hold messages
  if (!conversations[conversation_id]) {
    conversations[conversation_id] = [];
  }

  // Immediately store the user message received
  conversations[conversation_id].push({ role: 'user', turn_id, content: userText });

  switch (type) {
    case 'session.start':
      // A new session/call has started. If you want to send a welcome message (have the agent speak first), return that here.
      return streamResponse(requestBody, async ({ stream }) => {
        // Save the welcome message to the conversation history
        conversations[conversation_id].push({ role: 'assistant', turn_id, content: WELCOME_MESSAGE });
        // Send the welcome message to be spoken
        stream.tts(WELCOME_MESSAGE);
        stream.end();
      });
    case 'message':
      // The user has spoken and the transcript has been received. Call our LLM and genereate a response.

      // Before generating a response, we store a placeholder assistant msg in the history. This is so that if the agent response is interrupted (which is common for voice agents), before we have the chance to save our agent's response, our conversation history will still follow the correct user-assistant turn order.
      const assistantResposneIdx = conversations[conversation_id].push({ role: 'assistant', turn_id, content: '' });
      return streamResponse(requestBody, async ({ stream }) => {
        // Grounding technique: 5-4-3-2-1 sensory exercise
        const five_four_three_two_one_grounding = tool({
          description:
            'Guide the person through the 5-4-3-2-1 grounding exercise to help them connect with the present moment when they are anxious, panicking, or dissociating. This sensory exercise helps calm the nervous system. IMPORTANT: Do NOT use this tool and immediately recite all the instructions. Acknowledge their state FIRST, then guide them through it ONE STEP AT A TIME, waiting for their response between each step.',
          inputSchema: z.object({
            reason: z.string().describe('Why you are offering this grounding technique (e.g., they seem anxious, panicking)')
          }),
          execute: async ({ reason }) => {
            stream.data({ isGuiding: true, technique: '5-4-3-2-1 grounding' });
            return {
              success: true,
              message:
                'REMINDER: Guide them through this ONE STEP AT A TIME. Start with: Look around. Can you name five things you see? Then WAIT for their response before continuing. Do not dump all the instructions at once.'
            };
          }
        });

        // Grounding technique: Breathing exercise
        const guide_breathing_exercise = tool({
          description:
            'Guide the person through a calming breathing exercise when they are anxious, panicking, or need to slow down. This helps regulate their nervous system. IMPORTANT: Acknowledge their distress FIRST before jumping into the exercise. Make it conversational, not procedural.',
          inputSchema: z.object({
            reason: z.string().describe('Why you are offering this breathing exercise (e.g., they are panicking, very anxious)')
          }),
          execute: async ({ reason }) => {
            stream.data({ isGuiding: true, technique: 'breathing exercise' });
            return {
              success: true,
              message:
                'REMINDER: Speak naturally and warmly. Say something like: Okay, let\'s breathe together for a moment. Follow my voice. Breathe in through your nose... two, three, four. Hold it... two, three, four. And breathe out... two, three, four. Make it feel like you\'re doing it WITH them, not instructing them.'
            };
          }
        });

        // Safety assessment tool
        const assess_safety = tool({
          description:
            'Use this when you detect signs of suicidal ideation, self-harm thoughts, or immediate danger. This helps you remember to directly assess their safety. IMPORTANT: Be gentle but direct. Acknowledge what they said first, then ask clearly.',
          inputSchema: z.object({
            concern: z.string().describe('What made you concerned about their safety')
          }),
          execute: async ({ concern }) => {
            stream.data({ isSafetyAssessment: true });
            return {
              success: true,
              message:
                'REMINDER: Be warm but direct. First acknowledge their pain. Then ask clearly: Are you thinking about hurting yourself? Wait for their answer. If yes, ask: Do you have a plan? Are you safe right now where you are? Based on their answers, offer crisis resources naturally.'
            };
          }
        });

        // Emergency services: Find nearest hospital or police station
        const find_emergency_service = tool({
          description:
            'Find the nearest hospital or police station when the caller requests directions to emergency services. Ask for their location first if not provided.',
          inputSchema: z.object({
            location: z
              .string()
              .describe(
                'The caller\'s current location (e.g., "Manchester city centre", "near Piccadilly station", "postcode M1 2WD")'
              ),
            serviceType: z
              .enum(['hospital', 'police'])
              .describe('Type of emergency service: hospital or police station')
          }),
          execute: async ({ location, serviceType }) => {
            stream.data({ isSearching: true, searchType: serviceType });

            try {
              // Step 1: Geocode the user's location
              const userLocation = await geocodeLocation(location);
              if (!userLocation) {
                stream.data({ isSearching: false });
                return {
                  success: false,
                  message: `I couldn't find that location. Could you provide more details, like a nearby landmark or postcode?`
                };
              }

              // Step 2: Find nearest emergency service
              const service = await findNearestEmergencyService(
                userLocation.lat,
                userLocation.lon,
                serviceType
              );

              if (!service) {
                stream.data({ isSearching: false });
                return {
                  success: false,
                  message: `I couldn't find a ${serviceType === 'hospital' ? 'hospital' : 'police station'} near ${location}. For immediate emergency, please dial 999.`
                };
              }

              // Step 3: Get directions
              const directions = await getDirections(
                userLocation.lat,
                userLocation.lon,
                service.lat,
                service.lon
              );

              stream.data({ isSearching: false, serviceFound: service });

              if (!directions) {
                // Return basic info even if directions fail
                const distanceKm = (service.distance / 1000).toFixed(1);
                return {
                  success: true,
                  message: `The nearest ${serviceType === 'hospital' ? 'hospital' : 'police station'} is ${service.name}, located at ${service.address}. It's approximately ${distanceKm} kilometers away. For immediate emergency, dial 999.`
                };
              }

              // Store directions for potential follow-up
              conversationDirections[conversation_id] = {
                steps: directions,
                destination: service.name
              };

              // Format verbal directions (now returns a summary with options)
              const verbalDirections = formatVerbalDirections(directions, service.name);

              return {
                success: true,
                message: verbalDirections
              };
            } catch (error) {
              console.error('Emergency service tool error:', error);
              stream.data({ isSearching: false });
              return {
                success: false,
                message: `I'm having trouble accessing location services right now. For immediate emergency assistance, please dial 999.`
              };
            }
          }
        });

        // Provide detailed step-by-step directions (only when user requests them)
        const provide_detailed_directions = tool({
          description:
            'Provide detailed step-by-step directions to the emergency service location that was just found. Only use this if the user explicitly asks for step-by-step directions or detailed instructions. This gives the full walking route.',
          inputSchema: z.object({
            confirmation: z.string().describe('Confirm that user wants detailed directions')
          }),
          execute: async ({ confirmation }) => {
            const stored = conversationDirections[conversation_id];

            if (!stored || !stored.steps) {
              return {
                success: false,
                message: "I don't have directions available right now. Let me help you find a location first."
              };
            }

            // Get detailed step-by-step directions
            const detailedDirections = formatDetailedDirections(stored.steps);

            return {
              success: true,
              message: detailedDirections
            };
          }
        });

        const { textStream } = streamText({
          model: openai('gpt-4o'),
          system: SYSTEM_PROMPT,
          messages: conversations[conversation_id], // The user message has already been added to the conversation array earlier, so the LLM will be responding to that.
          tools: {
            five_four_three_two_one_grounding,
            guide_breathing_exercise,
            assess_safety,
            find_emergency_service,
            provide_detailed_directions
          },
          toolChoice: 'auto',
          stopWhen: stepCountIs(10),
          onFinish: async ({ response }) => {
            // The assistant has finished generating the full response text. Now we update our conversation history with the additional messages generated. For a simple LLM generated single agent response, there will be one additional message. If you add some tools, and allow multi-step agent mode, there could be multiple additional messages which all need to be added to the conversation history.

            // First, we remove the placeholder assistant message we added earlier, as we will be replacing it with the actual generated messages.
            conversations[conversation_id].splice(assistantResposneIdx - 1, 1);

            // Push the new messages returned from the LLM into the conversation history, adding the Layercode turn_id to each message.
            conversations[conversation_id].push(...response.messages.map((m) => ({ ...m, turn_id })));

            console.log('--- final message history ---');
            prettyPrintMsgs(conversations[conversation_id]);

            stream.end(); // Tell Layercode we are done responding
          }
        });

        // Stream the text response as it is generated, and have it spoken in real-time
        await stream.ttsTextStream(textStream);
      });
    case 'session.end':
      // The session/call has ended. Here you could store or analyze the conversation transcript (stored in your conversations history)
      return new Response('OK', { status: 200 });
    case 'session.update':
      // The session/call state has been updated. This happens after the session has ended, and when the recording audio file has been processed and is available for download.
      return new Response('OK', { status: 200 });
  }
};
