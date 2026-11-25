export const defaultDialogueTheme = 'conversation';

export const dialogueThemes = {
  conversation: {
    label: 'Conversation',
    script: `[Alex:] Welcome to the studio.
[Sam:] Thanks, Alex. Where should we start?
[Alex:] Let’s try a conversation.`
  },
  podcast: {
    label: 'Podcast',
    script: `[Host:] Welcome to After the Bell. Today we’re asking what a school sounds like when everyone goes home.
[Co-host:] I took a recorder into the empty gym. Listen to this. [pause 0.5s] You can hear one basketball bounce all the way to the back wall.
[Host:] How far away were you standing?
[Co-host:] Outside. That was the part that surprised me.`
  },
  interview: {
    label: 'Interview',
    script: `[Interviewer:] You repair clocks for a living. What’s the first thing you do when somebody brings one in?
[Guest:] I ask where it usually sits. Once, a clock worked perfectly in my shop and lost five minutes a day on its owner's mantel.
[Interviewer:] What was different about the mantel?
[Guest:] It tilted. A folded piece of paper fixed what a week in the workshop couldn’t.`
  },
  classroom: {
    label: 'Classroom',
    script: `[Teacher:] Imagine folding a strip of paper in half three times. How many sections will you see when you unfold it?
[Learner:] Six? I’m adding two for each fold.
[Teacher:] Try it with one fold, then two. Count the sections each time.
[Learner:] Two, then four. Oh, each fold doubles them. Three folds gives me eight!`
  },
  drama: {
    label: 'Audio Drama',
    script: `[Narrator:] The last train had gone. In the ticket office, a phone began to ring.
[Stationmaster:] That line has been disconnected for years.
[Caller:] Then please don’t hang up. [pause 0.5s] I only have until the next train.
[Stationmaster:] There is no next train.
[Narrator:] Beyond the glass, a signal changed to green.`
  }
};

export function knownDialogueTheme(value) {
  return typeof value === 'string' && Object.hasOwn(dialogueThemes, value);
}
