"""Authored riddles: traditional forms retold, and riddles of two scales.

Pure data. `RIDDLES` are classic riddles in the world's voice. A
`SCALE_RHYMES` answer is one word that is true at two scales of the world
at once — the game's central idea put as a question. Each row is
(title, question, answer, first hint, second hint); the maker adds a
first-letter hint. Answers are single common words so a right idea is not
lost to phrasing.
"""

RIDDLES: tuple[tuple[str, str, str, str, str], ...] = (
    ("The Voice Without a Mouth",
     "I speak without a mouth and hear without ears. I have no body, but I "
     "wake when you call across a hollow place. What am I?",
     "echo", "It answers only what it is given.", "Canyons and halls keep it."),
    ("The Faithful Follower",
     "I follow you all day and never tire, grow long at evening, and "
     "leave you the moment the light does. What am I?",
     "shadow", "It has your shape but no weight.", "Light makes it; dark unmakes it."),
    ("The Country Without People",
     "I have cities but no houses, forests but no trees, and rivers but no "
     "water. What am I?",
     "map", "A traveler folds it.", "It is a picture of somewhere else."),
    ("The Broken Name",
     "Say my name and I am gone. What am I?",
     "silence", "It fills an empty room.", "A single word ends it."),
    ("The Hungry Guest",
     "Feed me and I live; give me water and I die. What am I?",
     "fire", "It eats wood and breathes air.", "It leaves ash behind."),
    ("The Runner Without Legs",
     "I run but never walk, have a mouth but never speak, and a bed I "
     "never sleep in. What am I?",
     "river", "It always travels downhill.", "Its mouth opens on the sea."),
    ("The More You Take",
     "The more of me you take, the more you leave behind. What am I?",
     "footsteps", "A walker makes them.", "Snow and sand keep them a while."),
    ("The Weeping Light",
     "I am tall when I am young and short when I am old, and I weep as I "
     "give my light. What am I?",
     "candle", "A wick runs through its heart.", "It burns down, not out."),
    ("The Lighter Barrel",
     "Put me in a barrel and the barrel weighs less. What am I?",
     "hole", "It is made by taking away.", "A drill leaves one."),
    ("The Kept Thing",
     "If you have me, you want to share me. If you share me, you no "
     "longer have me. What am I?",
     "secret", "It is kept, not held.", "Two can keep it only if one forgets."),
    ("The Day That Never Comes",
     "I am always coming but never arrive. What am I?",
     "tomorrow", "It is one sleep away, always.", "When it arrives it takes another name."),
    ("The Thing You Give and Keep",
     "You can give me to another and still keep me yourself. What am I?",
     "promise", "It is made of words.", "It can be kept or broken."),
    ("The Shell Without a Hinge",
     "A box without hinges, key or lid, yet golden treasure inside is "
     "hid. What am I?",
     "egg", "A nest holds it.", "It opens only once, by breaking."),
    ("The Eye That Cannot See",
     "I have one eye and cannot see, yet I pull a long tail behind me "
     "through cloth. What am I?",
     "needle", "A tailor loses it in hay.", "Its tail is thread."),
    ("The Face With No Eyes",
     "I have a face and two hands but no arms or legs, and I count what "
     "cannot be held. What am I?",
     "clock", "Its hands never touch anything.", "It counts hours."),
    ("The Breath of No One",
     "I have no voice and yet I howl, no wings and yet I fly, no hands "
     "and yet I bend the trees. What am I?",
     "wind", "Sails wait for it.", "You feel it and never see it."),
    ("The Honest Liar",
     "I show you yourself with left and right exchanged, and say nothing "
     "that is not there. What am I?",
     "mirror", "Glass with a silvered back.", "It returns every look."),
    ("The Night's Sheep",
     "We come out at night without being called and are lost by day "
     "without being stolen. What are we?",
     "stars", "Sailors steer by them.", "Dawn hides them."),
    ("The Crowded Emptiness",
     "The more of me there is, the less you see. What am I?",
     "darkness", "A lantern pushes it back.", "It arrives when the light leaves."),
    ("The Thing That Dries Wet",
     "I grow wetter the more I dry. What am I?",
     "towel", "It hangs by the basin.", "It dries you, not itself."),
    ("The Teeth That Do Not Bite",
     "I have many teeth and never bite; I part what is tangled. What am I?",
     "comb", "It lives near a mirror.", "It runs through hair."),
    ("The One That Goes Up",
     "I go up and never come down, however long you live. What am I?",
     "age", "It is counted in years.", "Everyone has one; no one loses any."),
    ("The Thing That Belongs to You",
     "I belong to you, yet others use me far more than you do. What am I?",
     "name", "You were given it early.", "It is how you are called."),
    ("The Light Feather's Rival",
     "I am lighter than a feather, yet the strongest traveler cannot hold "
     "me for long. What am I?",
     "breath", "You have had one since birth.", "Divers hold it and give it up."),
    ("The Still Climber",
     "I go up and I go down, and never move from where I was built. What "
     "am I?",
     "stairs", "They rise in steps.", "A landing rests them."),
    ("The Bridge of Colours",
     "I span the sky after rain, have no weight, and cannot be crossed. "
     "What am I?",
     "rainbow", "Sun and rain must meet to make it.", "It has seven bands."),
    ("The Sleeper's Theatre",
     "I happen only while you are away from the world, and fade as you "
     "return to it. What am I?",
     "dream", "It comes in sleep.", "You wake from it."),
    ("The Travelling Stay-at-Home",
     "I go all over the world and never leave my corner. What am I?",
     "stamp", "It rides on a letter.", "It is licked or pressed."),
    ("The Full Hand",
     "I am full of holes and still hold water. What am I?",
     "sponge", "It lives in the sea, or by the basin.", "Squeeze it and it gives the water back."),
    ("The Daily Breaking",
     "I break every morning and am never mended; I arrive without a sound "
     "and no one can hold me back. What am I?",
     "dawn", "It is said to break.", "Birds greet it."),
    ("The Head and Tail",
     "I have a head and a tail and no body between them. What am I?",
     "coin", "It can be flipped.", "A purse carries it."),
    ("The Standing Sleeper",
     "I have a neck and no head, and wear a cap I cannot lift. What am I?",
     "bottle", "It holds wine or water.", "A cork stops it."),
    ("The Thing in the Words",
     "I begin every echo, end every place, and stand twice in the heart "
     "of a week. What am I?",
     "e", "Look at the words, not the things.", "It is a single letter."),
    ("The Keeper of Words",
     "I have a spine and no bones, leaves and no branches, and I speak to "
     "anyone who opens me. What am I?",
     "book", "A shelf holds many.", "It is read."),
    ("The Thread With No End",
     "I have no beginning, middle or end, and I am worn on a hand. What "
     "am I?",
     "ring", "A jeweller makes it.", "It is a circle."),
    ("The Falling Riser",
     "I fall and never break; my sibling breaks and never falls. I am the "
     "one that falls. What am I?",
     "night", "Its sibling is day.", "It falls at dusk."),
    ("The Patient Eater",
     "I devour mountains grain by grain and am never full; give me long "
     "enough and I will finish anything. What am I?",
     "time", "No one has seen it; everyone spends it.", "Clocks measure it."),
    ("The White Field",
     "A white field, black seed: the one who sows me can read what grows. "
     "What am I?",
     "writing", "The seed is ink.", "The field is a page."),
    ("The Road That Stays",
     "I go from place to place and never move. What am I?",
     "road", "Wheels wear it.", "It connects towns."),
)

SCALE_RHYMES: tuple[tuple[str, str, str, str, str], ...] = (
    ("The Path at Two Scales",
     "Around a star I am a path you can chart for a thousand years. "
     "Around a nucleus I am only a likelihood. What am I?",
     "orbit", "Planets and electrons both are said to keep one.",
     "It is the way one body goes around another."),
    ("The Skin at Two Scales",
     "On a shore I am the house a soft creature leaves behind. In an atom "
     "I am the level its electrons fill. What am I?",
     "shell", "It encloses.", "Electrons fill it from the inside out."),
    ("The Circle at Two Scales",
     "Ice and dust make me around a giant world. Six carbons make me in a "
     "molecule. What am I?",
     "ring", "It closes on itself.", "A finger can wear one."),
    ("The Centre at Two Scales",
     "In a world I am molten iron far below your feet. In a galaxy I am "
     "the crowded place its arms turn around. What am I?",
     "core", "It is the innermost part.", "An apple has one too."),
    ("The Tie at Two Scales",
     "Between atoms I am shared electrons. Between people I am a word "
     "that holds. What am I?",
     "bond", "It joins two into one.", "Chemists draw it as a line."),
    ("The Turning at Two Scales",
     "A world does me once a day. A particle has me without ever turning "
     "at all. What am I?",
     "spin", "A top does it.", "For a particle it comes in halves."),
    ("The Haze at Two Scales",
     "Over a region I carry rain. Around a nucleus I am where the "
     "electron probably is. What am I?",
     "cloud", "It has no hard edge.", "Storms are made of it."),
    ("The Reach at Two Scales",
     "A farmer ploughs me. A magnet fills the space around itself with "
     "me. What am I?",
     "field", "It is open ground, or open influence.", "Physics has one for every force."),
    ("The Swell at Two Scales",
     "I cross an ocean and break on a shore. I am also what light is, "
     "when it is not being a particle. What am I?",
     "wave", "It has a crest and a trough.", "A hand can do it in greeting."),
    ("The Limb at Two Scales",
     "A traveler has two of me. A spiral galaxy has a few, each a hundred "
     "thousand years of light long. What am I?",
     "arm", "It reaches out from a centre.", "It ends in a hand."),
    ("The Crown at Two Scales",
     "A saint wears me in a painting. A galaxy wears me too, a faint "
     "sphere of old stars and dark matter. What am I?",
     "halo", "It is a ring or sphere of light.", "It surrounds, and does not touch."),
    ("The Band at Two Scales",
     "I hold a traveler's coat closed. Between two worlds I am a wide "
     "ring of tumbling rock. What am I?",
     "belt", "It goes around a middle.", "Asteroids keep one."),
    ("The Rind at Two Scales",
     "On bread I am the hard outside. On a world I am the thin rock you "
     "stand on. What am I?",
     "crust", "It is the outermost solid layer.", "Beneath it lies the mantle."),
    ("The Ends at Two Scales",
     "A world has two of me, both cold. A magnet has two of me, and they "
     "never part. What am I?",
     "pole", "North is one.", "A tent stands on one."),
    ("The Charge at Two Scales",
     "A rider leads me across a plain. An electron carries me and cannot "
     "set me down. What am I?",
     "charge", "It comes as positive or negative.", "Cavalry make one."),
    ("The Pull at Two Scales",
     "I keep a moon beside its world and a traveler on the ground, and I "
     "am also the seriousness of a matter. What am I?",
     "gravity", "An apple is said to have taught it.", "It bends space."),
    ("The Quiet Part at Two Scales",
     "Between galaxies I am the great emptiness. In a promise I am what "
     "makes it worth nothing. What am I?",
     "void", "Nothing is in it.", "It is another word for empty."),
    ("The Band of Colours at Two Scales",
     "A prism spreads white light into me. An atom signs its name in me, "
     "line by line. What am I?",
     "spectrum", "A rainbow is one.", "It runs from red to violet."),
    ("The Trail at Two Scales",
     "A comet drags me away from its star. A coin shows me on the side "
     "that is not heads. What am I?",
     "tail", "An animal wags one.", "It follows the head."),
    ("The Seed at Two Scales",
     "A cell keeps its instructions in me. An atom keeps nearly all its "
     "weight in me. What am I?",
     "nucleus", "It sits at the centre.", "Protons live there."),
)
