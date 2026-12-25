import os
from sarvamai import SarvamAI
from sarvamai.play import save

client = SarvamAI(api_subscription_key=os.environ["SARVAM_API_KEY"])

# 1. The AI buyer raises an objection
chat = client.chat.completions_v2(
    model="sarvam-105b",
    messages=[{"role": "user", "content":
        "You are a busy shop owner getting a sales call. Raise one "
        "objection in one short Hindi sentence. Reply with only that sentence."}],
)
line = chat.choices[0].message.content
print("Buyer says:", line)

# 2. The buyer speaks
audio = client.text_to_speech.convert(
    text=line,
    language_code="hi-IN",
    model="bulbul:v4-flash",
    speaker="simran_en_customer",
)
save(audio, "buyer.wav")

# 3. Sarvam listens and writes it down
with open("buyer.wav", "rb") as f:
    heard = client.speech_to_text.transcribe(
        file=f, model="saaras:v4", mode="transcribe")
print("Sarvam heard:", heard.transcript)
