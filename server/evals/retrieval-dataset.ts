/** `answer` is text the right chunk must contain, so the labels survive changes to chunking. */
export interface RetrievalCase {
  question: string;
  answer: string;
}

export const DOCUMENTS = [
  {
    filename: "clinic-policies.md",
    text: `# Appointments

## Cancellations
Please give us at least 24 hours notice if you can't make it. Otherwise a $25 fee is added to your next visit. The fee is waived for illness and family emergencies.

## Late arrivals
If you arrive more than 15 minutes late we may need to shorten your session. It still ends at the scheduled time and is charged in full.

## Minors
Clients under 18 need a parent or guardian to sign the intake form and stay in the building.

# Payment

## Ways to pay
We take Visa, Mastercard, American Express, Apple Pay and cash. We do not take personal checks.

## Insurance
We do not bill insurers directly. We can print an itemized receipt with code 97124 for massage therapy or 97140 for manual therapy, which many plans reimburse.

## Tipping
Gratuity is never expected. If you would like to leave one, cash envelopes are at the front desk.

## Refunds
Unused packages can be refunded within 60 days of purchase. Single sessions are not refundable once completed.

# Conduct
We are a professional therapeutic practice. Inappropriate behavior ends the session immediately, at full charge, and the client will not be rebooked.`,
  },
  {
    filename: "services-and-prices.csv",
    text: `Service: Swedish massage; Minutes: 45; Price: $85; Best for: relaxation and first visits
Service: Deep tissue massage; Minutes: 45; Price: $105; Best for: chronic muscle tension
Service: Sports massage; Minutes: 45; Price: $110; Best for: athletes and recovery after training
Service: Prenatal massage; Minutes: 45; Price: $95; Best for: second and third trimester
Service: Hot stone massage; Minutes: 45; Price: $125; Best for: stiffness and poor circulation
Service: Cupping add-on; Minutes: 15; Price: $30; Best for: tight shoulders and upper back
Service: Five session package; Minutes: 225; Price: $400; Best for: regular clients`,
  },
  {
    filename: "preparing-for-your-visit.txt",
    text: `BEFORE YOU ARRIVE

Avoid a heavy meal in the two hours before your session, and drink plenty of water during the day. Alcohol beforehand is not safe, and we will reschedule anyone who appears intoxicated.

Come ten minutes early if it is your first time, so you can fill in the health questionnaire. Bring a list of any medication you take.

WHAT TO WEAR

Wear whatever is comfortable. You undress only to the level you are happy with, and you are covered by a sheet the whole time. For sports massage, bring loose shorts.

WHEN TO STAY HOME

Please reschedule if you have a fever, a contagious skin condition or a stomach bug. If you had surgery in the last six weeks, or have ever had a blood clot, bring a note from your doctor before we can treat you.

AFTERWARDS

Some soreness for a day or two is normal, especially after deep work. Drink water, skip intense exercise until the next day, and use a warm bath if you feel stiff. Call us if pain lasts longer than three days.`,
  },
  {
    filename: "frequently-asked-questions.md",
    text: `## Where do I park?
There is a free lot behind the building, entered from Oak Avenue. Street spaces out front are metered until 6 PM.

## Is the building wheelchair accessible?
Yes. There is a ramp at the rear entrance, an elevator, and one treatment room with an adjustable-height table.

## Can I choose my therapist?
Yes, tell us when you book. Maria and Devon work weekdays. Priya works Thursday to Saturday.

## Do you sell gift cards?
Yes, in any amount, at the front desk or by email. They never expire.

## Can couples be treated together?
We have one double room. It must be booked at least three days ahead.

## Do you use scented oils?
Our standard oil is unscented and nut-free. Lavender and eucalyptus are optional. Tell us about any allergy.

## Is there somewhere to shower?
There is one shower beside the changing room. Towels are provided.`,
  },
  {
    filename: "membership.html",
    text: `# Wellness membership

Members pay $79 a month and receive one 45 minute massage of any type each month, plus 10% off extra sessions.

## Rollover
Unused monthly sessions carry over for up to three months.

## Pausing and leaving
You can freeze your membership for up to 90 days a year at no cost. To end it, email us 30 days before your next billing date. There is no exit fee.

## Sharing
A session can be given to someone in the same household. Other transfers are not possible.`,
  },
];

export const ANSWERABLE: RetrievalCase[] = [
  { question: "What is the cancellation policy?", answer: "24 hours notice" },
  { question: "What happens if I have to call off my visit at the last minute?", answer: "24 hours notice" },
  { question: "I'm stuck in traffic, will I still get my full time?", answer: "15 minutes late" },
  { question: "Can my 16 year old daughter come in for a massage?", answer: "parent or guardian" },
  { question: "Do you accept American Express?", answer: "American Express" },
  { question: "Can I write you a check?", answer: "personal checks" },
  { question: "Will my health plan cover this?", answer: "itemized receipt" },
  { question: "What does code 97140 mean on my receipt?", answer: "97140" },
  { question: "Am I supposed to tip the therapist?", answer: "Gratuity" },
  { question: "Can I get my money back on a package I haven't used?", answer: "within 60 days" },
  { question: "How much is a deep tissue massage?", answer: "Deep tissue massage; Minutes: 45; Price: $105" },
  { question: "Which massage is good during pregnancy?", answer: "Prenatal massage" },
  { question: "What do you recommend after running a marathon?", answer: "Sports massage; " },
  { question: "How much does cupping cost?", answer: "Cupping add-on" },
  { question: "Can I eat lunch right before my appointment?", answer: "heavy meal" },
  { question: "Is it okay to have a glass of wine before I come in?", answer: "Alcohol beforehand" },
  { question: "How early should a new client show up?", answer: "ten minutes early" },
  { question: "Do I have to take my clothes off?", answer: "You undress only" },
  { question: "I had an operation a month ago, can I still get a massage?", answer: "surgery in the last six weeks" },
  { question: "I woke up with a temperature, should I still come?", answer: "fever" },
  { question: "My back still hurts since yesterday's session, is that expected?", answer: "Some soreness" },
  { question: "Where can I leave my car?", answer: "free lot" },
  { question: "My mother uses a walker, are there stairs?", answer: "ramp at the rear" },
  { question: "Which days does Priya work?", answer: "Priya works" },
  { question: "Do vouchers run out after a while?", answer: "never expire" },
  { question: "Can my husband and I have our massage in the same room?", answer: "double room" },
  { question: "I'm allergic to almonds, is the oil safe for me?", answer: "nut-free" },
  { question: "Can I freshen up afterwards before going back to work?", answer: "one shower" },
  { question: "How much is the monthly membership?", answer: "$79 a month" },
  { question: "What if I don't use my membership massage this month?", answer: "carry over" },
  { question: "Can I put my membership on hold while I travel?", answer: "freeze your membership" },
  { question: "When is Devon in?", answer: "Devon work weekdays" },
  { question: "Is 97124 on the receipt?", answer: "97124" },
  { question: "Is there an entrance on Oak Avenue?", answer: "Oak Avenue" },
  { question: "Can I pay with Apple Pay?", answer: "Apple Pay" },
  { question: "Do you have eucalyptus?", answer: "eucalyptus" },
  { question: "How do I quit the membership?", answer: "To end it" },
];

/** Questions the documents say nothing about. The best result is no result. */
export const UNANSWERABLE = [
  "Do you offer acupuncture?",
  "Are you hiring massage therapists?",
  "Can I bring my dog?",
  "Do you have wifi in the waiting room?",
  "What year did the business open?",
  "Do you do haircuts or nails?",
  "Who won the football game last night?",
  "Can you help me reset my email password?",
  "Do you have a location in Denver?",
  "What's the weather like tomorrow?",
];
