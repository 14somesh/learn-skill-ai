import os
from sarvamai import SarvamAI
from sarvamai.play import save

client = SarvamAI(api_subscription_key=os.environ["SARVAM_API_KEY"])

# 1. The AI writes one line in English
chat = client.chat.completions_v2(
    model="sarvam-105b",
    messages=[{"role": "user", "content":
        "Ask someone one simple question to help them practise speaking, "
        "in one short English sentence. Reply with only that sentence."}],
)
line = chat.choices[0].message.content
print("AI asks:", line)

# 2. The AI speaks it
audio = client.text_to_speech.convert(
    text=line,
    language_code="en-IN",
    model="bulbul:v4-flash",
    speaker="simran_en_conversation",
)
save(audio, "english.wav")
print("Saved english.wav")