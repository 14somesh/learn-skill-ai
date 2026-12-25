
import os
from sarvamai import SarvamAI
from sarvamai.play import save

# Initialize Sarvam client
client = SarvamAI(
    api_subscription_key=os.environ["SARVAM_API_KEY"]
)

# 1. Generate a Marathi sentence
chat = client.chat.completions_v2(
    model="sarvam-105b",
    messages=[
        {
            "role": "user",
            "content": (
                "Greet someone who wants to practise speaking, "
                "in one short Marathi sentence. "
                "Reply with only that sentence."
            )
        }
    ],
)

line = chat.choices[0].message.content
print("AI says:", line)

# 2. Convert text into speech
audio = client.text_to_speech.convert(
    text=line,
    language_code="mr-IN",
    model="bulbul:v4-flash",
    speaker="ishita_mr_conversational",
)

# 3. Save generated audio
save(audio, "marathi.wav")

print("Saved marathi.wav")
