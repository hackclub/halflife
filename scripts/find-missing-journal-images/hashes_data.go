package main

// embeddedHashes are the still-missing journal images from the December 2026 upload sweep: SHA-256 -> {extension, project names}. Listed plainly rather than packed into a compressed blob – in a compiled binary a few hundred kilobytes of source costs nothing, and anyone can read exactly what the tool is looking for.
var embeddedHashes = map[string]hashInfo{
	"00872483c5a78445e71a287dacb4b904a1806118aa1604038c2fdebaa7c98a0e": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"0099548013b4b12dc35a416892e067eb884349c4e6f8318b597f729e03753269": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"00ab584315167d178cff8feacdc75594248e7856f97393ca7ecf9b0a8d30587b": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"00c2bf62867ad6aab7d9201655843ef7896d0ea2a93281e8c7a18a5ebb264e22": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"00d94f591963b81b6c14eb0153ed7610ea44c9e5a349d9c3ed8bb13a02e73a3f": {
		E: "png",
		P: []string{"Meidi"},
	},
	"010991509e89fc43845ad6d2a4b28465a06da8fd7b313d66844fb4c5da22f2a9": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"01297279922bf6890a39bed6bf11613ef9e23c3e798e3ad19cb1400161342944": {
		E: "png",
		P: []string{"Meidi"},
	},
	"012fcb5f26aeae35e0678db9d2d56feaeabce9133852b633a2e3c59a26e3ca6c": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"013ca22c40f731b3aae5fc02dd998366f0fe00747a02dded8a434b402019c1e1": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"01a23103301863c9481db97c206a5c5cba2f49ba7a39d7a84cb6930bb6405b29": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"01c4568ba138c19ee12245066b0ad480ab1319747e647082d96f8ace606e68c8": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"01eb0c8f8f99a2fc372e31579642c75a0343caaaabafef1633e19f70acf6b711": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"02064525147d919bdf2f5e5a25365e30aeae34e6cc110986ff8859da79c72309": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"023420d982ff10831eb8d2ab3fd61f0e914e30147f8a4cc524d5aa62a938fc2b": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"0264d09eecba305b53073cc41bf1939b3f2e449c5b5e6795f8346d2a2cd6739d": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"02d5f9c747f7ee6807e4fc3960f3478528e904698cbbf52cefa380892048c213": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"02e4d78e30957e88308fbf00059d60a403315a6da92eca8594dbb0d083ed2385": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"033144ac5bb8c806baba3d3cce4982ac08179ae4dd9047c5d6c9791217175347": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"036b88a05168f5078be613690a4303d9e48670c22a3b2578f65b4b1264cdfd50": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"03addd0ff71459aca2de323809f4dd74d63d3b4ca99b34b916b2ca65a856cfb0": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"03ee85f1ed34cc872cf669dc808787592b91d830e8233339260304698b473c5f": {
		E: "png",
		P: []string{"Nugget Desk Buddy"},
	},
	"043a638008d388999f849824eaee00d048b2973d32daf7c6cd394fc6d3522316": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"043c484a0865b67b23426bb016f8424085fd1d2082c95624489f8a06726ba95d": {
		E: "png",
		P: []string{"The OG Keyboard"},
	},
	"0471f83605a7db6ce85bfb83148f89a7d041ce4802770b8b05cb353014224933": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"05339dcdb3652a6a16b6f1d90bc96bd4dec5e8dc8a7f601b0a864e7d9ce76645": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"0547d542b32c690e4092cd85cfef083acf4067b3c88fadc385c6021d106f7ec2": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"057d139ce70864a19a4453176f3155fd75b02294abee9277bda53830c5d4726c": {
		E: "png",
		P: []string{"Aegis Core RP2350A"},
	},
	"05ca2ebb7da7e4258c7c198b25f0629f651bb1449a57af92329390e41f5df00a": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"066c3aa5dbbd41c22cdcbf1a5e9fb5cd2edaf976c02179e2609fc2a4bdbe4d01": {
		E: "png",
		P: []string{"My display project"},
	},
	"076dcfe5877c4a6a846dd160bf4ddd794df2c121f4b0114293cbe8d9cfa17f57": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"07ab5dffba99b9f07b32312b8e6f0287e49101e7ef06cca49d58c6ced31690f8": {
		E: "png",
		P: []string{"LoChord"},
	},
	"081a5d280f39954309a18d9b5d6ec89a8e8106168fe9d01050028a5bb05fe932": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"0868034e1cc6aa4a9a6668556460c5516e766c072abe4c808bd42dc327ac4371": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"086e2e6f1aa9edba47921146301a7b3b81e87da07930d328f7e135b4075c6533": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"088e610db0bc311fd85a092d1c63ecc61e1f559871f3b47f1bd89f023afdf254": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"090ada5b6e24feffca9ae54d090e16d39e647c87b2a30c171899bfc0d07a0f6e": {
		E: "png",
		P: []string{"mimimomo midi keyboard"},
	},
	"0926f3761584a4cac85156452fc83b786a77377c21de287b9b3c673eaae2c3b8": {
		E: "png",
		P: []string{"Starbie"},
	},
	"092f47b7e75770cfd4966f66c12eefe591daac4f5f44b714444fc9dbe1a28bf7": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"0964ccb30f9fb20ae89fccb64f8fb19c4bfac99b7c836f3d71f262a49087af03": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"09901b53e3251d03429dc90a8a6ffe3d43c75f8b00ef888b7ce8ffda67ba3387": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"09f751cba9fedeb158b33ee86254dce468dc14580fb2066c6d683e24c7076fd4": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"0a0acac590cdac8bb15a65c13eb6a5a0c495193705d938d3c96e673d60176c75": {
		E: "png",
		P: []string{"Orca"},
	},
	"0a1184753b0bbbab6da99a0de0c9835ffafbddac33978fd7519478619bebd9a8": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"0a68b4f068d968a57aaecbab4bb2da801cfe1edea0b9148bb995a97d9b229c27": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"0abdc09aafe896ac9f3f3326fe079cdc5a1239d437559a2a0238e4a4c736fe72": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"0ac41977af37f2432565b72db0175a293561157892525cd261d528ac5eb21dd3": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"0b2d8e03a6dc986a088681d14a551e5d7781fb4861a36d71759fc5277689bc39": {
		E: "png",
		P: []string{"The OG Keyboard"},
	},
	"0b84f5c649f659e7357dd7b52297ba9633692f48a94d95eb2b34f3760e4575d3": {
		E: "png",
		P: []string{"C-Night"},
	},
	"0b86fb3d1502fd135a508ae9fcaa5298a04d537b67f5c071ee18d6edf768d1ae": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"0bbc800f1c979fd82b54f6531ac1d2820ac6ea2da5878c032d8f8b6a887069f4": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"0c7974d56ab4041347cbd18e8a886a089ab6db5887c1968f1268975d80af5f02": {
		E: "png",
		P: []string{"Starbie"},
	},
	"0c925e519be0fef2e85306f7b4962e9616a8d2d6e13d00be9c16b4251bb49b63": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"0cb0cf4b0c2208079259076cfc07b8425a4fdbf816222b1d7df0c74faa6f3729": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"0cde036ab84ef51b28d16629a7ca019b30cb33df0ee25ae0e6b1a7816535170f": {
		E: "png",
		P: []string{"manual printer"},
	},
	"0d00333885bec6610034f0f0bfa84ab788d94d02efce4b0467c27bebcc74c20a": {
		E: "png",
		P: []string{"FluffelBot-Controller"},
	},
	"0d01cc40895e0a8565f129096826608e0e67b3618f3f56eb4f20942208571069": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"0d1b305aba78142178d938c0b93254bf2c592a586af3ae96b2fed1b181cf80f2": {
		E: "png",
		P: []string{"Meidi"},
	},
	"0e00eda602ace4cdae6cb29a061a9bdb0c2c5658f167bd7abd3ab8c25b12da69": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"0e1aa24b3b8a705a6c9081c5c6f41562f8a57da92d245b8ee01cc6ce5001cc48": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"0e244d23f22db152d9f314030eaac2ff546f21e0dd907a820802519ebecbd909": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"0e32fbebdf2bfd193f7bd940aba96e7442e74178eb322ff9a72cfb99fa350d7c": {
		E: "png",
		P: []string{"Meidi"},
	},
	"0e53fc596d179e8a8e9b452e007d322a3946b67c6d99883e75eef01c79c15f67": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"0e80e7e146060a413ba591bc762e2a54464021d50253fdfe325b8cfc649c088d": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"0eb55e8ad621e39a8d3c3b98fc9110d6f83e7549a5da1868c1b4599c43f2cf5d": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"0eef0b615948febf11d23122962e0afb844a0529fa8d27801fe6be3db12a2f7c": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"0ef028c38784793ffd2b6c95141bdaa58c19aabce9aa14ba852871157a7b2b29": {
		E: "png",
		P: []string{"KeyBored and KeyBad"},
	},
	"0f0e9d4b661fbcd712359223607b032ea4f2dceb425705696deaac773f808f96": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"0f1078f38f99d9b03af4decd82a40100acacaebcd72a122b61a31dda63f7676d": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"0f2f9ed9fe844ef1ff5a86258dda7cf21ff90c76a7319f88fe542e74ce21ae3e": {
		E: "webp",
		P: []string{"NFC-HackerCard"},
	},
	"0f881d4cb7247784a95269b1635e3270f6c5451754a12b7eda5fca5be74c5462": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"0fbb18b60293918432fd4ba83afe789ec0c6304c1861b7bb9741c9b3712f9f34": {
		E: "png",
		P: []string{"manual printer"},
	},
	"0fc1632c46b33abceede76c22a4e3e021be2e4be84997cb84844790f5d08327c": {
		E: "png",
		P: []string{"split_keybboard"},
	},
	"0fc566a1c5fbdff47d731e657bf106d6ce8374a08e247488ed1cada0134da7c0": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"0fe34346c3df6f8fae1aa596b616802ab3b53634c77eac443ef427d5b7bbab95": {
		E: "png",
		P: []string{"kiwo"},
	},
	"0ff522e51893b858b31f1473e17f0b7a769c241ad1b34814ee1b787daaba3982": {
		E: "png",
		P: []string{"Canard"},
	},
	"1058f5f7d7bfa71626182790f1099461eb417f488f075895d516f9a5cb78d984": {
		E: "png",
		P: []string{"E-Ink Cool Badge"},
	},
	"10726718d709175c4c9bd79f2663c2725f669e26026402c09e7e902922242015": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"10de932e2828239c9d016501ffbcb9c3cf5c3bf32e99801fdcd9690e54be9e4b": {
		E: "png",
		P: []string{"Programmable Guitar Pedal"},
	},
	"11255761de83b5c9380c5efb5ee39482af9fb74c14bf74a548f8ac1d100a7c86": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"1162af5b6316a31fc002aba010887192b201aa9efde732bb0bcaa623e9905918": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"11798b5d76e2e0a135af7350b328473ccb8cccf1c75d29dede8d362640e0fd61": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"11a38b75bacc76dbf315e9d0499dc26b6a3fa476b7c4b923052cbc665b85195a": {
		E: "jpg",
		P: []string{"FlippeFloppe"},
	},
	"11a83e3ef468ac93410c75928c5a4f5cafb51c4022b28f535118def7a9b767df": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"11d9d3b5ef73817e710f3cea2e214afe76976a0090010bd8405121738ab85be0": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"11ec58a9f8cc7d0a234912e6b63719af79c034ae8f376f9fb9f997043a08e882": {
		E: "png",
		P: []string{"Calculator"},
	},
	"11fd98639a6632cd6b496e066048beed7ee39748306f2cde59cecf6342a140ee": {
		E: "png",
		P: []string{"xssbold"},
	},
	"1216f2ca5a815344ffe67044b54e4d2c1174a3f1e2ac8992c694915f97ba72be": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"12194bf6be52474924741cd8f69540818f6bc9653101abb56ea572c62f17c664": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"1234591bb2ac6c1993535f97f6d0de233948281644a92dffc7623a7271b24cd0": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"123afae4458f86ac97fc5d5b1b2d31da952d063fdddb0e8b833cd51b085ef1e9": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"125d1dfb6284d581e5f0d2d797d1e21c79247b71fb86398cf7d77223a458cd9f": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"12754d953b9bb000c7916618aca9b17f0e4f99166d7ddd6e790d5e5b82ffc769": {
		E: "png",
		P: []string{"C-Night"},
	},
	"1280e838415b33d1fd986912384bf3512498e0a24fb7b14ea17771228f381ec0": {
		E: "jpg",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"1311c67eb82559d5543ef8efaec8088e1f15da299ee99d9b8da6cb7e11ccebd2": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"137010f946921583012d6674d3d8363ef9aef1d255793624202d6387ba0e6132": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"1390e22c64c9d800f58bb9eb1a96c0a5c86a406665dfc723cefd3d4d3ae509a2": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"13c6ec5cd3ba2901ed6a96b241fc2a4a3e0d86718e6d713542d695898087dbdf": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"1400ee6aa76562a14e2c73b037fffb1423202784426eb3c9d26ad8ec7c6a094f": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"1403fa4cca9ee7022d9d3d20048279bb0f72e30fdd3cb87c61038a5704f26ecf": {
		E: "png",
		P: []string{"C-Night"},
	},
	"148b84d19d246569e34d2dcaca37bd40b506c363b633e367a574016d6613fe09": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"14c2f7b454e5a49701d344d44ed04594fed8b9469ac6f078692f884d46fa5a2b": {
		E: "png",
		P: []string{"Bag_Tag"},
	},
	"14c3f295a1ca68c0306801badcbe6e89ffef4a07623435f1ce8f9850926db85f": {
		E: "png",
		P: []string{"midiboard"},
	},
	"14fa7c54203a661293adb4b83b9901f1ab43a47d7e67ac1938ac0fe4af3a1c9f": {
		E: "png",
		P: []string{"Modular PI HAT"},
	},
	"151417c05c34a8951801b8f0d5136700d057917ced42da1553499471e9bce7ba": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"1571cc7461128462b5bb40c7d718f07290df3d0a5087f9d08602581b0f9c4602": {
		E: "png",
		P: []string{"Programmable Guitar Pedal"},
	},
	"15caca935d71db0b93b9a778f6dbc776500f442d537fde757d515fb565ec853a": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"15cebc2f093feb040f2c74ae2998ace82e400860b0e5a27becd4def804b97df1": {
		E: "png",
		P: []string{"Turtle PCB"},
	},
	"16046001e08af714684c96f588579287dc2d52c517a9ea3259b94e71e5f7e074": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"1667d09231e9cebb5dbc7e65281975c1d0f6dfb3b50caffc72b4e5f4619a9901": {
		E: "png",
		P: []string{"Canard"},
	},
	"16aead96af1fff34838654880b55f863e43fccd4fa639c17a3d634bdad311933": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"16f3c99d068d947da5438c2888bc717a039b70cdeee943963184b9f340398ae0": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"174abbfec9edd01b57fc56bf118a6fa2c2f4a79e521a4cb7033f03c7daf902f6": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"176a43d1905294e4291977f98b2572e9d1501ba9c35e5838439b06c78b73a419": {
		E: "png",
		P: []string{"Dawcket"},
	},
	"17c5225cff88bacdb6049dc3e38ffd5a474990ffecc8b28bea945f94ce5d97a7": {
		E: "png",
		P: []string{"LoChord"},
	},
	"17cbb2e0860c193dea99baeea2592176c5c7337602012fed3d9400ca0e192e4c": {
		E: "png",
		P: []string{"Hakronomia"},
	},
	"17f4548478d53ff7d5839c178e33ac98c238f78bcbc05b098b52a4517b19d84f": {
		E: "png",
		P: []string{"Canard"},
	},
	"180e499872b99b954ed53d876c16b7e65bdb853bf28a9e0b66ecfa0920b6ae85": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"19292728b1871b47ba23b16c7320bdbddacedc19b786a4e288ce1451833f2eff": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"192b1ff1e0bf4a1ea9d2d7340b1b818f62930fe43e6cc6f680e837022427c058": {
		E: "png",
		P: []string{"C-Night"},
	},
	"195ef6fc4e8d4eda6d586cda91658f1331e9001016b5fe7af16c8576355ba15e": {
		E: "png",
		P: []string{"Laser harp"},
	},
	"199b916d20088c80554e35d5e6b3831c62d5294794e2c48104ce2f6e0a1e7539": {
		E: "png",
		P: []string{"Laser harp"},
	},
	"1a290ad31ac26bfcc430284b207d80ec37284f0573a5c649799adcea8d8e5905": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"1a381f502833bf905593bc9652dc45cf93e5c0e090ced8ca03073511b17591e9": {
		E: "png",
		P: []string{"RPSBOT"},
	},
	"1a43ae7348f6d558cc52614842a6af4c595e378ad8238c538ef96f3fe3f3cb4b": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"1a5db3796f8caf114ffbaf349875bddcf1d04d471a8b71af1a0822de3259012d": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"1ab0c36bf9d0d4b8fbb57057dc80e636cfc52f098911b863b0486e04b8eda23b": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"1ae9ad5d0d0a78bf7182a3747d1d1005ec5746d6275581d0e849d173fb39c0a8": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"1b2cc19c6fbff214b7613cf10d302a38d8d38c127354741392983a672fcc7a68": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"1b82f8948f1ee993b4d354804c6b2a9ffe4ada7a4756c39b2373613607f02d06": {
		E: "png",
		P: []string{"E-Paperify"},
	},
	"1ba29286474cbd5e2196ee8c26e07548cabd8a0416b27616fcff749ca534bb0b": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"1bbeecf07432d30868b21a9a547a50f2f1b88edcf43b0153afa0bf3944cf9e6f": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"1d40dc277d5eaeedcb4a97be5b0a0e49c830d934c24b2f307f922918fdf5b7a9": {
		E: "png",
		P: []string{"Mechanical Wall Clock"},
	},
	"1d44eda3dfda3ffc2a8f5c92af7969fab20b51860b9ec7b0e3fd8b3463780b1f": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"1d5fa2ddc7818c04850e099c7f55c06276257d71d2915c8f1f43b302a7103ab5": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"1d78032200a236f585891f74c1b8f922ac8e54452f2a2d6cd8b702f5862af2bd": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"1dd902c4ee1239ae9dcd71c6aa535aeb85d9cc2146ae5a206928a7ea4a1b059c": {
		E: "png",
		P: []string{"simons_bread"},
	},
	"1df2a4e099947c001226ff1c197bb60a28b8522114236325d7b1d66f7a8e8306": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"1e35818fa86e0247680a6e243bee2b9fd00a42822a98066e8e75ff2dd1a00714": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"1f1b0b5d576512c2f772672eb3c00691dd3c265eccec36b339eacf79f3cedbd3": {
		E: "png",
		P: []string{"Dawcket"},
	},
	"1f4f5132d0489184ba3e80ef0e30479a856a3a1556cb6d753a54b9e4da56f9a1": {
		E: "png",
		P: []string{"split_keybboard"},
	},
	"1f52d43841fffc567042eca27aebb5aaef5a8d909b5f3c49d9db93f05223a1ef": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"1f6d67f42c2b44dda2fdb5a93be77ab2fa9c2e7950de145f488aa3d13bcb9f97": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"1fcc5e9c02efc9da9c2d23d1945571be9b25d15aefbefa7e56d154d00c2525ff": {
		E: "png",
		P: []string{"FlippeFloppe"},
	},
	"1fe1644860403039aee5c4522d5ac61b5c0ca70d8fd1ee8f4e344303a0c8e92c": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"1fffdd3a22848e653bca159cedfd6581f67f905887bdcf194829816366d48464": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"2018980bca82e9fbddae6dea3a039aa6c9300dbd39587091e8a0ad94dbcc9816": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"2021ccbe8318b9cf17079cbc3ddbdfb644297d035aa99091342bd77a9c253e61": {
		E: "png",
		P: []string{"midiboard"},
	},
	"20422e3e9c18e8cd439adcd9f0704a51a0c897017915367e350fb3b2c1600be2": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"2048891e0001cfcd9eeb899d8355d5bb596066f122a800a8ad93ae15248157cf": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"2058f929a7ccbeb8cd4efdde0dc9cc1dcb00831720e86e0a08deb27a682f7d1b": {
		E: "png",
		P: []string{"Matrix audio visualizer"},
	},
	"205a2622af6ff44e9f7e17db6d680c9a4b368ad5a29e2fad27605e3078e576d2": {
		E: "jpg",
		P: []string{"Reflectle"},
	},
	"207806d842d92253ce4ee2a756e0725b649c19dc8880675f1e0eb37ad30f3035": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"20cf7f244d9eb62a8c5cf4571efa11739e43a4926289c515fa9aa50bf025341f": {
		E: "png",
		P: []string{"midi keyboard"},
	},
	"20f6e40760504961a51c3a41f345847ed6236c61e8fe7086ffd3963f3d310d71": {
		E: "png",
		P: []string{"E-Paperify"},
	},
	"21134658e18490537daec54e3e33978eddd0c13de85a064bf57676af3601b355": {
		E: "png",
		P: []string{"mimimomo midi keyboard"},
	},
	"21359d86dc0e142db65cf2206cb0f1bede0b8d0b1ae343c0f55112106e8ccc6a": {
		E: "png",
		P: []string{"Meidi"},
	},
	"216ea84ed3dd391fa5f108df1c4dc2a31b0ff669c08f719c910dc0a62ebb83da": {
		E: "png",
		P: []string{"Meidi"},
	},
	"217270be01b648e9126d240388cf2cd36227b5d9ef14381d8d1b5473a2a0ad9c": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"2197a3b13096df3e71bf7c69b7a89e32f1f2f1ab238bfda8ba857e38990fcebf": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"21ab780e5e741ca7fb7294c603219ae928526d5b09aa735768af42126df3e797": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"21b230a891eb6ef58fc018d1f4f08ef09573b935d18edf0164260617a7869dd4": {
		E: "png",
		P: []string{"Keyboard"},
	},
	"21d58cb3470efe0a887ff2519368b29e0418f0b13fb706cbe1502a0fa93a2462": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"21e0c35df80773b7ab5c8283565d35904273f00f6b25cdd0b5429601f73fa735": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"22098201a53fc486791893ebb9dc628877d2b0563cb325fcc9ede92faed48f42": {
		E: "png",
		P: []string{"mimimomo midi keyboard"},
	},
	"222b87a8dfb39ef9a040290e0500de1fe0deb0db3f8e300cd653e247a0ed7175": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"224ad18c6382154c36fedcc1b55f3768706de4c5678ff964eb3374c63ad8dc0c": {
		E: "png",
		P: []string{"LoChord"},
	},
	"229dff0057ea2c81f311fb7d11bff0b42777bf51f30b65dce01d2c5314ee86be": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"2319534d7b4966523af79819355aba7a16bc50cdb4944ae703e573ad348cadaf": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"2371f4772b11873fa58924868fa5daf963c93915860f93bcf363ecd090d2bdb1": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"238b975e36803ad48313c10895c286064d362429564837534a0fac573e6f3418": {
		E: "png",
		P: []string{"PicoScout1"},
	},
	"244b5162726d7a2fb59db44ef7af03bca21f2c37600aaff8c0f3fcb3640d01f1": {
		E: "png",
		P: []string{"C-Night"},
	},
	"2468e89606069cb4308c5571336f1a3d45858891c56b81118a2ffcbcb4554056": {
		E: "png",
		P: []string{"The Astronomy Files"},
	},
	"2486fac4d9f62b46deb69f28f4c50d25f32b7b02678993df76f54e50a465b646": {
		E: "png",
		P: []string{"E-Ink Cool Badge"},
	},
	"24ba37661ce0daf9f1cf550533db0be3b162542aef84d6c5e4b4264e2c7c2e77": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"24f6ceede3140004698b2d587b6d8d688d2a80090e49bc1770078c1822a29e26": {
		E: "jpg",
		P: []string{"E-Ink Cool Badge"},
	},
	"24fe58016fbf103d947521f6cd8664cb17a7deed0ac4cd91cda6e4fa0f51b219": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"2507faf7796d22fc67f60198dd1165d1c7a08e19bb27f8db6f2509feac5a3f61": {
		E: "png",
		P: []string{"Starbie"},
	},
	"251ea9bb764a5679af1c02803003b44f45d3b86cbccf69bbb4d2caf6f0b22434": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"2535a5f938d30ca3dcd643c8ff45597355d8c01e08f6e0bb674ad7696cc8eab4": {
		E: "png",
		P: []string{"simons_bread"},
	},
	"25525d9e932fae17bb330626f7e4909397624ca158c7ee0809723bd900723e07": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"25558b01161b64d3f655891d0a8e70e8b6269eef433e8f4386daad4638d87771": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"2561f1bd37f57895a2413c7be132dfd2a69187e920b01052771192893978a6a3": {
		E: "png",
		P: []string{"Keyboard"},
	},
	"258262b8855a299cdd1d52a696e41c9ba16be23f6e22a25480f68b51b8fab3ab": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"259fc6da1b46045369bbfb4ec5ef4893a5d1377fc04e932adaba6a8dd6a1f76c": {
		E: "png",
		P: []string{"simons_bread"},
	},
	"25d7ac1f2b05f325a07e62ec5e3adde0a51ba6d44fe101ee406dc1eeb8170996": {
		E: "png",
		P: []string{"Canard"},
	},
	"25da06aed61e53ce6539c591e995799f44cda44a09f0953a89c1a69c265b032f": {
		E: "jpg",
		P: []string{"Reflectle"},
	},
	"2626b13e75b8b49351782fa89fad7e8c6668b6a77ffb77e130b132f043371e92": {
		E: "png",
		P: []string{"The OG Keyboard"},
	},
	"2649a2c278724a00f1371329d8ab82a7df239f95dd750edaaa06e4e546c9e2a5": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"2649b6f96674840e0140f2f640967411ede2d9edfd301e55088d233c8f540a59": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"26b7ede69fe71047bee66403d9cc3c50a3ad224e7d1a1933cc503cc5b1a08ebe": {
		E: "png",
		P: []string{"Keyboard"},
	},
	"27151fb81d29d8d1929c73c9a11bd9bd286e45d8020fc645f77e26b839184225": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"272a0e191bd56a56d5fae537da43b6993c769947e5c7fba969c56229fb2960b8": {
		E: "jpg",
		P: []string{"Tetrapack"},
	},
	"27377a56721f2cc721bf2815d6bf2434a3f88e3fb5daef00836b45c093927285": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"2752e03f3309c62d73cda0411450f9d1d0b179207014bfd6d8001708e32a034c": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"27542d6332df68014c633930e3a49e24f2f7d7e5f003757bb7a6b17f7f5040a2": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"277f565d9e08e68d8c9381ff071aa6f62b168da20edaca3ef744d6a7bef4ee34": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"27c4c2a0db84efa662bcb1486f6ce5cc9fc6fff891a927688eda757029a01708": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"27f3234b921d171741e67f8f6a41563657f247fd3805f63484d2cf38db841d2e": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"2808bb402edf4c7ca8f7a6a1ae98eac0b3b666e4b27e8b9da97536c69c395818": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"28892d768ce8c639a84b4b8417d42083740ca8c6b87bcecc8280fec50895508a": {
		E: "png",
		P: []string{"Turtle PCB"},
	},
	"2904d9a3aa35063157214519fc2f6af6f66fe5be2a6ec56e542d48176bf47cf7": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"29272bb427d3dea8ea762cd87bab512252bbf33d752c3db92ef37a7e7a4c2f21": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"293a921b820e55d9ff3167dd1077f17a8c91ce5846f5898130b230d2c848211e": {
		E: "png",
		P: []string{"Laser harp"},
	},
	"293af195d04127a8d08cbfafd1e9dbd88577a83853d2d3f6c30da351bb944562": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"297ae38fe5f959a1ac79c286ce9fe5602a68d513ae0dcc2c85e09cae28c111f0": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"297e61f921d044f9f34f91b50f3b8cf38145d8176b49ddc2be29a2314238cd26": {
		E: "png",
		P: []string{"Turtle PCB"},
	},
	"2ade9649ea21b2ba04e6f99304524ef38df081dca2e4b20aed664d0a2a629d11": {
		E: "png",
		P: []string{"Merbl run"},
	},
	"2afaf606808babed83e626483385d6aaa5b492449f4ae51fca1843cebf3303f6": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"2afec7e1cd107b566a309bab9043156cd9bf83d3388117eb0b2f73bae7060c2f": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"2b0d865ae280d08f738f109f05de6704d066432cfbc0ca0a1b172252d408ef8d": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"2b3248dc0cee7cf3c739b6de4ffa43cf8feba3a5a389c8c5efacf89f30b54979": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"2bba4738f9b4b97985098936489255e0c43acf7c62c0217e62d5e2995100c095": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"2bdd60af1280af916eb335c0bdd81a59f98c7f6b4d19df502dfd646a2cb01124": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"2bf50f8cee98062fbb5c2866da52d75fbc9dcaaf5426c05b483655abc8b2420b": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"2c2843c130344103e1912a607392eee8bde71004cd80e5cd58ab172f1b62824b": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"2c4062be7f2e779029b6d690997112b0ecccdc43e04c51f988f4bd591575685d": {
		E: "png",
		P: []string{"manual printer"},
	},
	"2c40e5aaaabb317dfdcaef56bdac82c2a480e56e79282a530d7dbd23c4873728": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"2c71446067d7d4bdf3ca296e73d5cc44f0b55f558d9c7fc8b5645e1ee80b3b1a": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"2ced419fe49a5d5de09419c3a873e6230cbfffc29aed509bba59cf6e3244fac7": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"2cf05129aa00f3c840e33336a77dbebcfd733a4f9a89b4d6590266d8554902a1": {
		E: "png",
		P: []string{"split_keybboard"},
	},
	"2cfcb44b3ac2f22d72fba34d3f278e0ad8b3cd5605bf35d127b6f391e067aefb": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"2d105dc54d7869a923b74e1f6e79fc99c13ceafe998a27e8308936218741f4f1": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"2d575ff350e96d5ad409a0400445706bbb47f7aaebb5153cd35e55190fbadadf": {
		E: "jpg",
		P: []string{"E-Ink Cool Badge"},
	},
	"2da691f33b17cbaaac5cd8bb22aade12a0514353861fabddecfccbbaacabf312": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"2dfae35f6c6450539ad1f26416342ace1bad944a0b0d2db4541495b3c07e855d": {
		E: "png",
		P: []string{"mimimomo midi keyboard"},
	},
	"2e60ee178d636ced4065d8b23b5a177989752bbe96a4bdfe7ff7dcb779059981": {
		E: "png",
		P: []string{"Canard"},
	},
	"2ec45fec221df61a7b621fc98f65ed3f5f94e2009924d1c91d611e153046324e": {
		E: "png",
		P: []string{"Orca"},
	},
	"2fbdd6df902cc42e4ffa0419bd17c5f7d3371184f7ddc1a82e98f2c44a78ad2e": {
		E: "png",
		P: []string{"Hakronomia"},
	},
	"302f1fcdc9cb12b40aa768e2bbb057b8daa21d09244cbcbb3aa1a2bf1ce0aecb": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"307d78a65be3dad995f6e58bf8f490a8ab22afd4170470b3b44b53f73940980a": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"309172e650587838c078e4c54190251c45517cae58bc214cc413a342e16e2041": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"30af0240f819d8f5dc3aad505a8f83d18393f3c287323ff7bfda8c3ca6b6a2f0": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"30b3968027a83a40077c5394191cd5c5d808cc0e0cc828696a33a83ac29c35e8": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"30bb674e3e7631087a6f85c5ee1b288af0a48db414e02208c2ca9697f7c1e6bb": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"31088bf33c7a798ca6910f78385577352932e2be86ab85c640963e30595da053": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"310e6987d1b574a5bbbbfb4deb6c989391d961e909fa7fb14ec8282410ba3521": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"315391bfd3630f919862fbd9e9a3cfa962df9e2f8d544dfffb441455734f5dc1": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"31625df3ecaaa159a45c255bcb3e02dc97fa0d3292880dda4fb088ed6496bc04": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"3199eb8ebfd84021428ee69b96ef5837a7fad2b106a99b903a2732f016971ebf": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"319fb369885603097653e9f5fb52adb1dbde9405fffae7a8a2653f8586ed9316": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"31b8f43495d49b6346b6775aae651d604f27e69918a6db8cfa26686db18dd947": {
		E: "png",
		P: []string{"Jackpad"},
	},
	"32071312ce82927ef46e9f42d3bd4c4d65e515d5c524dc4256dfee7ed93567b4": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"321f58195588e085a88419e3e39cbf91dcf6793ffb729b8c16850c5526d951c8": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"323f03872a38ceec4ed78c67293e49797b90febd53a99fdbd5b0743f9b90dddb": {
		E: "png",
		P: []string{"Merbl run"},
	},
	"334f1d4830fcabd20152aeec00cee6511280cc854b3a0470a50312b84c8dfe3b": {
		E: "png",
		P: []string{"Turtle PCB"},
	},
	"335612264575253caebf5f8549026c05d9d0fbdb01a1c8c11706c9177048f773": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"33986a7e5c3c5f412b361f2efc9268b0b7f36672a0edebc702f39d776c070a61": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"33cdc3b4fa62a899d142ca5b12681cfcac8124165d76dde457656151eca97c2e": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"33eb92ae7536c8af3a9fa96b823eb9e536ca2126e83a7ef0a1380fcf6075fb32": {
		E: "png",
		P: []string{"My display project"},
	},
	"33ed366f9bc9ca4533561ad0d78c7496c539ea4b7762dbd9d8aa840570b4f582": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"3464bd0b7872a9acfe7a187da2c3fc7f147e129ac73c0690ecceddd59b22e291": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"34a24b664f522f824f179d77ae5d2144213cd077a202a817baf9927790656d7e": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"34ac6ecbc14e669831cd5c4b0afafac48a5cf326842e60627c94face6bf56f9d": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"34e616e9258941d8d45212bab00b697ed8235bda55029483308fe337005b4121": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"34ecde63cdae76fdb9d6b2b92a5ecb03bf3ecae49682877ea6b1ec1c3652bba4": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"350c0fb299a4017f2554c44baa9e637f21fef9bfaeb582b019d99140ce081f66": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"352921c8fed2fe3a71ec0468dffc4c57dd2fe7dec4d6750096cb482da1037cb6": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"3556067f07ce337cb05a267dbfe5402440fb7c35f39210434483ed5c1f097337": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"356fe0343ed2831199a279cb0cc6325811f270c51e085b44e9fc97dd10d010e1": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"35f8bd26e04d9b66d7a27d2f87e4f01319714ef7cc66fbc76751ee8d81273061": {
		E: "png",
		P: []string{"C-Night"},
	},
	"360841e3c6632000f23a962499d1b93399558ca4cb3d668c5c264d8e21843915": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"361a919550c899fb2663368fb07083c34684b5dcbd4f2c48078dfdb031d76d8d": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"362dbac4805d82917505106ef476555b84124a000e5aea0cd7f232a032e843dd": {
		E: "png",
		P: []string{"Merbl run"},
	},
	"36661791d1bdf1c872624e1622d1ba3c26a31557202d3fdd16d98db5b3d61a3f": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"36b603e0678347c5d7c142dd1791cb1e17f005802a87d84c882495cf7fc41c17": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"36bcb5ec8c705d3137d09f2ed8c0d407a31231657d9db7cdf0a906fbf822545a": {
		E: "png",
		P: []string{"E-Ink Cool Badge"},
	},
	"36d39b6260562a75929e3a0dde8aa50ff681933c62f877f39db3c25235a3546d": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"372ddd8d289589bb439162fb763f13379b7631533f5a9157571b1dba76d4b9f1": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"373f67d4db0adfe4cea371057a22df7983b029184e4e8ab1961257d43184c35b": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"3867fd3ff9737c6be53b53499ef664741e3eb797f5a27f2ab36fc954c59b10fb": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"38755ca3b7335c6150ec3f44320eb8e26913d8861e1480ee6f8c42bf6fbfc2ef": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"38abfe4e2b272e9c7a4baae6248912714633520604f5c65d5abec22c134690fe": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"38bad34b3336975c0bcd464d6f26676f18bea4be014e9d19439a8461aa0127db": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"38f59760f210fe3e8a808c3887f2d7882736456101154f592e9b992fe45d6967": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"38f8b4f199756744be947ba8ee3f211c45189fec32b44a6411969560478f1259": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"38fc0a63649012cf6f0ba77367a421c9467ec233169e5441db610405299bd8a8": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"38fc422a46dea20b0bbc2e8a73e81e026c5cbc945d2fd0fde6225d75a25cab28": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"392dcd5401af65cb332c941b2df3c6a453e6a656d72a7faf857b3344aa6a095c": {
		E: "png",
		P: []string{"LoChord"},
	},
	"3950dc7e5383f9587b2817e88646235452d57f659e85ae21ef46d08fe01755f0": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"398bdef88cfe522963286914686541be476d9b2a32e75ab629f7cc9d3beba53d": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"3a3622a6e9f4532c3b86a4bca732e91630fe130ae3634a2e0494c2a1b46f10fb": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"3a55673614a6da57b3ad3da57ba497fa35078b716cc869e210aa5a213d9a1513": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"3a70cb1afcab74d747f64ad71af2c4dea82cd9ddc283c5f2be8db3f8732227d1": {
		E: "png",
		P: []string{"Not-a-block"},
	},
	"3a814a9679af552f85649cab0edc292a68d8def733439f72062fc8ddb02cb0a7": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"3a8b47f788fbc3082b66289d2838c8f14e6d4003e3e3fbfe3c779009c94c2f9a": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"3ace6920869c679f575ceab56d4fdb2a28731ac6f10055db97a0593903e4be1e": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"3b207b3c5a85a1b0abb4f8550740b2c3c7bc5b3aa71224c7439cb3386591b64c": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"3b23f1707de95c31022b7c03e690e74436159bc70b66043610e616b600200080": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"3b4629140435b628ac07006693aefa58cbba017ecdf9eca0b7789a88834c8250": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"3b5ace3ab668bb7c23e5a62f639637225596bc04ec16e739bf6498769c9117c8": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"3b6575da33fd58d4f4da879af67c64a5edc681381b90efefa9541d640af3b127": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"3b7661e77d72fb1686030a9b434f5b404ac636baeb6a7c67900e232a29115adc": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"3ba13260df8631e7ec12eeb852c0987a5a6021bd1fecf6a7b475cefe4cdbc119": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"3bb855e7c06d41bd7e1e191bd9203caf91b6efb91b11b3c4e1586acc9b8958fa": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"3bd4b6847df88c5cefd1421f17c8939b74f8adca0861d16d9e40df33aa528ba2": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"3bfb11de0a2ce9b7ec085ba437d17a989341228dbdf6b1a22dad1cf8e98b4fe4": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"3c0565aa83295e6c9328fe54d192ab687f3e8f7c955b8d6aef72a2c4747c34d8": {
		E: "jpg",
		P: []string{"E-Ink Cool Badge"},
	},
	"3c23e93cf5220c3d75b035135a273d8335905ac647570ae07cbfee64d5bd68f8": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"3c6bbe9c48e4d6ef1bcfb13f729a24a480a39080f6ac240169c4e5ff8e8c00eb": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"3c7323b4493164a2c485ba42c36bc3318ce048417cf2661f324d38e3f402f389": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"3cafb07e12e564cfdc21d786c0ea777d7f53f1b971e7856144165c8d851f76d5": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"3cb21eac2e1b47c38b4b466d1e16ac54a431b0881aa181b537367a107a3d2c0d": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"3ccae18c1f74af20d32c466661ae089915bbcc9ea5a3cac93f327bc77b119ae1": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"3d246851676b35db5783eaf1ad32210986df127237e2ccd902ca798fe434cf3d": {
		E: "png",
		P: []string{"midiboard"},
	},
	"3d2e90efc05ea35ad33b9dfb509e9574bd415110d5a04552997fb629025d6185": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"3d7dd42ecdc937ba4f761c33aaf3392dbb229cb352142eced35a90c2d4908e33": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"3e3e20b6f52b9dfee2f8685c88e9fcf97aa2f86549de078a075262f2fba47838": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"3e924f759af688fae488c87db963dfec5210baf7ca5e28de27dcbb41e1478ec8": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"3ea2d931088a8d55f28ba1d65149810893201b53b867f784a2cdfc328371947f": {
		E: "webp",
		P: []string{"Cyberdeckie"},
	},
	"3eb291c965b319aeed0b248cd423a5212e22db836e9c5876a145cbd6f8547fc9": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"3eb8bed658471d4f4f1e70c538df32e0b88d1c1478383850fb89c159cc1c6dbe": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"3ebcd1fb3a0363420dc4ce122294f45eb39d1a6a28e3a0d745ab82e07dadab8c": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"3f1436d13e386214aa4567804494ec8346c68dab853a487f96da89bd0f835cdb": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"3f713d84e28cc0d4abc53d5f5a8557ec5b2f1bb80c229ae7f4348c09012e7d44": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"4024f6c00f5539c7e843b823318187d5db5ca865212e17f51cd3166e3c2e478f": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"40256a66a7fa2847b8709dad462720e98d6013b4c375a6f3d7aac08b04c2988b": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"40b0a08dc4069fb34a5dbd1efc1be710cff13de714993daa283be1be7c4eee80": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"41aa293ad1da6537e06cda3052184cd7a143a3f3f445074503f5b9ac037f71f2": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"422232ce4ac766d3cbc9c5b66119807301257a6f6f92333781ac67c233270476": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"42330ae26008e76c7962021affec24f4cb6780f816251329a113ea0334371040": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"42b5d291e20955690af1e7573b3e9f29ed75f0c40250e450a37d98ad4d6f0419": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"430d1424650820eefba7e46754f5234831a90c2b6e5a0f7a83b2ef625cb0f8f0": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"436cce0be30e7d24f7fec70f06d7ed76975a2f01277b0f317080cfa8c2056911": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"43cc30c05cddfb325294be5905f9ad67bd4762ab730773f5aa42d50378368071": {
		E: "png",
		P: []string{"Orca"},
	},
	"445d3e38224cdd9ebd8ce1b2e25d406efe5e6aa34ca1567c31cee7502f5520ab": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"449438fc1522bcc103d9b80155156eb208f5c80dd1fa08d3d2265a6db247fe1b": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"44d04fe22037896ee325c95b79f6dc3c6dd3ecd01479692efabfd62801daabc6": {
		E: "jpg",
		P: []string{"RGB Tiles"},
	},
	"4516bf0f604de2a94321cd7a5524141e3ec86bd0629a16ea815295cba2f7660b": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"455b8ee169aefd54c6ab7b305d1f253d2010cc55139d83b9d8ddb707f6f1fe56": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"4581893c0d309612f2461a1802639e756da8b9bdf116d95e1131d4c4ebba42a2": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"45976a9d2fb053db24c9298101cff3ebde316241e63bfa5518fad9014a56100d": {
		E: "png",
		P: []string{"E-reader"},
	},
	"467597bafb51a4f4ddeaa2e3bf838abd7cd629733077a500a3332ac0b7e34eac": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"46cbfec9037762d2ad5cb44e93c637303fab71661a8c466909c8063f2f16a7c0": {
		E: "png",
		P: []string{"RPSBOT"},
	},
	"46e0d7022cc99a127cf0e9e20b94a23cff3f86ffff3a4e39eee9cfd9207e8bdd": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"46e4549a1fe1e7497e775087f241f70572ed559b3f47204f89d24b15eaa950e5": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"472f4b5dbd64c95a17b91088b6f1a85a7ba428cd3d0f64d99b8733de72f1abf9": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"4764ea042c1fc6a584f2f4cee563de885ab069f8ce14a47f4fa6da83630508f9": {
		E: "png",
		P: []string{"The Astronomy Files"},
	},
	"4797cc62feff30304f1d6cb22e2e8cfb4d1dbc8d8c44b5d086f2c154f8abf4cd": {
		E: "png",
		P: []string{"midi keyboard"},
	},
	"47af8220b0387b0371d89c9163c556335a72190489f312e9e7a81a7f5a44c33c": {
		E: "png",
		P: []string{"Starbie"},
	},
	"4822a1819f22cb405be7b924b9a18565036408c01a2cbd17b9b6f11ffbe79f2a": {
		E: "png",
		P: []string{"USB Rubber Ducky"},
	},
	"4845ffbd6960a84a63b291779d89d48cb34469d069f2da7c938c21a26f7e7b26": {
		E: "jpg",
		P: []string{"RGB Tiles"},
	},
	"4847d2f9bc20880413eea7d418ab254c51a2bf56923359636be1f4f573d9817a": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"48482d5dab56beb1b82a1059ac7c84895580643554d8b5d5d614ca77f986a6d3": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"486147153ade889057cf3dfb48db4d585c16b63a57a26d2ade7e9dded8123276": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"48b03ce9d4b3b7ed4fe28cf5ca74c5ceaf64905f2e5a776d0f881e51a7105ef2": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"48d1dcb7e3488913412d36d3d5626032478eabb8976cb368e6a5961d746db690": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"4915a787d1f18ebfe8810c77511557b12ee51799de6e753db5da8629b59c408b": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"496055b4a3c6d63a2a7b72fecd3418ab0d4308a47fe6d83033c8e2b1d9424b03": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"499a5da9060b5b9d47233dc88bbfebb8c7815816aec723fff1fb19d7cdd4b2a9": {
		E: "png",
		P: []string{"Canard"},
	},
	"49c2b2c2f23a12f62453e4d910036cb612af05cce8cf04a6afa716505d409bd4": {
		E: "png",
		P: []string{"Laser harp"},
	},
	"49d90e6bc5804ab0b51501885d1f0325ceff9c0c07a08d059606cc70339ea55b": {
		E: "png",
		P: []string{"C-Night"},
	},
	"4a1751f5f292bf54e3405ebc1df8f14011aa014a1803f1ca2f10b197ae189500": {
		E: "jpg",
		P: []string{"E-Ink Cool Badge"},
	},
	"4a6429c8448a882ea9ed2d91586e4ce44f20402e419071357b6f8353c1dcc54b": {
		E: "png",
		P: []string{"RPSBOT"},
	},
	"4aded00b5c6f9df72d7683462c59d3f4dd8e7f381dc24b70d079c21b052d2932": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"4b4ed9c584a4be9c1bfb28e69625bd10774eebfdc6aec597d7f2e770fad84a00": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"4b6b1e83e27a7536a6477fc56795a943754f53abbe8ff57181ed49b6cf28a220": {
		E: "png",
		P: []string{"Meidi"},
	},
	"4b9ac65d63a2f6602a5c9b3f44be177d453a3ad35637740e0bba34d01bfebc30": {
		E: "png",
		P: []string{"E-reader"},
	},
	"4bdd8a2bd32dbac266c7f96a1b58adef2b9be7acb05a8b7d4091130cd4471d2c": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"4be1a35a0fff302640284929cb94b104ac99f496b06692a2fe21f6f05a3e268d": {
		E: "png",
		P: []string{"Programmable Guitar Pedal"},
	},
	"4bef005d059e505851e9059a8bcbd2f318831118731023ad4b388a2f7c9e40c8": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"4bf7f7f6a93598a9b79f3114513051e011ab8711cd4182e90df03a324960f0da": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"4c0ef336334d652c28ea99b007edfe5d17e1ec3830e823cb7fcb28f632c15573": {
		E: "jpg",
		P: []string{"E-Ink Cool Badge"},
	},
	"4c4a81d2ca2050058b986f6534df7461864ffcddcef08eaced7aacf677912302": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"4c7cf92ff4140a8da768b7699cc094dce0877c911fad81d0edc7dd65c65ebd95": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"4c8d34e05c75e66e6c2f2739da076fcbe03f3b80c2d29123ad3dab30e0c7d441": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"4caa653fa9d6ccbca3eb20ce550bef4c8ab3c0cdd72974250a08995cc74c7ad9": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"4cf693f3c22fb773caa94b61fc26ba4e443713a48e60564a9f36f2fd292d6ccc": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"4d079d22fdf52dce339148aacf5e61a52c611e623b40e87a45c4e6d99dcee6c8": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"4d654f6cceb1a7287dece0d2165708b2f5ec082ca94dcbf1f2487d9bd2935490": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"4d6a2a4f61c74a7f0f7cf1898f7d6cc7200e2801859358ebaa9538144a587e33": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"4e0b8705f8eae49cad7ba99800f48d6a5901041e5ddc1d287fdf6e6cca6fb921": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"4e0d651eb86a67472f89ac596642c8935ea94fe4b57468c7549c48aa61dbc23c": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"4e4821307ec6489e7f10b51d406000e423ac9acb8473c40b4bef57a683f326b0": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"4ec64cdf128ff7a0745584479e97021bc191e7fc7f0d182ae0420da332607e7b": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"4f36786cc9b7407e6b0ac688e884266ea8e9639a60e6e148d4dc2e7fdd5b9816": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"4f83d448150bbabcdceabb33ade1d766335246fbde1708a966e646144fd2c52b": {
		E: "png",
		P: []string{"Canard"},
	},
	"4fa0509b070c15a8822108727d0203c6af0ab1a37b0954faeacb23d01509ff1b": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"4fb70f8c9bd0110e493e8a43a5d5b7de06e060625c91b359ade2d1ce1b7e31a3": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"4fbdb2e6f7d11fe42132f7988494f1626f5bb9f3cc585de845d7b6b7069b271e": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"4fda3ff29422b5dcf4b93f3c4357c496e79fa219962363edfd79f90000fb0b15": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"50043d1acc04a1e9e75ac0adb3b725ba0e21927028e57404ffacdd9cadfb32b6": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"503f14f9579e18572da33cbeb9784b3c0cc856384af01a8de596ada18b8e534b": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"507ec9e0c40ae12493594f9fca38a6b6605e5a7f9c0b2ab4d5d435f49bed9259": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"508d50ae8e5ef8366033b5855b01d6ae9f2ac3fb1b70acc1f3a1ae67d7fa3b7f": {
		E: "png",
		P: []string{"C-Night"},
	},
	"50b406332d364d96e1d49c2f6b8e4d792fe9463f598e334a6ea4a2986060aee9": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"50ea2d235c977c204c3a1d80c8e64e8f8f4f7617a28bf403fb79c61051846079": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"50f1f49db201e63da6720dd323f5a8009838674fe541f60aabc873e80be4a75b": {
		E: "png",
		P: []string{"Calculator"},
	},
	"50fced76a47141cd515cf4a0d4d6bee02f79f72c6c23120176d593582628f481": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"513a5780f083e3e23f726cd26a46234104565c3193dfb07b418a9371eb4c14bd": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"515b10388f9509f569beb65dcb13a9f379f1f70263fc5f07af9c8ccb8930f343": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"5187cfdb8bd96861892a0fc36cb76b5b257e856f7d15c44902d7be39783a6e98": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"51b93b82b353b561e0868897e8f24991b211d93a9570f2782097c56246c9cd64": {
		E: "jpg",
		P: []string{"Reflectle"},
	},
	"51d47e9520aaf5da58c74b1b830fe34d3309e1d6b07522cbe64d9181487edb4f": {
		E: "png",
		P: []string{"Canard"},
	},
	"51d51ffdce5448f2bede4172e8cf80d037a3686af0b911b110e90466be68481f": {
		E: "jpg",
		P: []string{"E-Ink Cool Badge"},
	},
	"51fa67720b76caef3ac78f119039d596262e16c66320aad7dca3378729634364": {
		E: "png",
		P: []string{"E-Ink Cool Badge"},
	},
	"523e412d19e7dbefbfdace34c9ec6fb09d22a84417bd53bc1374463628138a07": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"5275de8a5ef2e96e7f5136c738cc5d10c3f7e18049678cc3d93c8019c5666f4a": {
		E: "png",
		P: []string{"Programmable Guitar Pedal"},
	},
	"52e5abbec296d2710cf07b0c8232ad69ce1c465ffc7b9223b3d3959e6b1ec5d9": {
		E: "png",
		P: []string{"Canard"},
	},
	"5315c8a0546107af1e25ea445b5a84a78746009be309c7739c59f32b5055dbf8": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"53752400edeccd5e503a7adde650370e7750d9a31c9f55e57746b820ce48ae39": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"53e32a4420714ac132ec9a1794d0f401838b8b04cbab61eb913dfe93a76cea6b": {
		E: "png",
		P: []string{"Starbie"},
	},
	"53e7a217ab057e93a10516497d7012002d95b8be2715adda7f8f33bab8fb3d02": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"54452d0aad2da2462fb4f12c354aa9e9c4cd4e2385df4f7ca1902e2e8398d780": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"5482661c35072e639583d6ef93481165286d5d2edee1f804bb80d4e261d87b55": {
		E: "jpg",
		P: []string{"Tetrapack"},
	},
	"54bd7d1fa492bcdd040c7cdaeb546b26bc465bfdd180e4c94b3c38a2d878f752": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"54c046873b21e3b55c5d93d0f5b4667db4b4254455924c54f72639f0afdf3da8": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"54d2667f400b449f0ccd418daea85c4d5b422b2aeae10069744d3723f6154958": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"550b16e27e019026e2ac44115edb11deb0300591cdae0196ae755d893c369fcc": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"550dc4776985c18c1fda8284beee66c1a9b401b5c9558af7d3cf9724520395f6": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"55254291120668a19a4c2767b7f9e788532306c71b03777a156bb81d00450923": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"555d0799e33f01fd212b0764475855736dbdf7d33153a1bd55642786eaebb2b8": {
		E: "png",
		P: []string{"Orca"},
	},
	"5567e091b6b3c12ce4e7be1fb6fe659f8498c5ed483d2f2a3fb1c470a584aae1": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"558c5f7e7d14217130b64fb6233c03c1afe0b9f5e65d4629fa9a4c2125058159": {
		E: "png",
		P: []string{"My display project"},
	},
	"55b296f163a09be0621b18e84e7e5f49fa4e7cf206d8bee4b281a4a5ac305316": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"55c7469ab89eb3ddb6eb6e2f0ac8a226d709eeeda52a75eeb5e19086d4c1f3c0": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"55c97c39ccdbfe9969fca86f4965b7a8a8879861c2ead7fe0cbc8f9283adef41": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"55d559a95b3362522ebd9e63b57b0a37ce82da43dd5310f1a324fd226c3c0cf6": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"5645bce12624409f24326e19bf6f19277b6b4140e31071280d70765ea0e994dd": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"5660a19c942af55d4026fe80d3acd8e5235e29f0d2dc1b061ce65e53ece7595f": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"5668fe7be70112f4ee4859e7d9c903cb7394829bda451a093fb56edb0bc582fc": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"569d41ed99dd6c68717b0ad187983b135a1ae038c79f612843924aab93cf1938": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"56a1312772fc850953ca5888f025a1aa10f6539f0d8e759bd6aa0ff5819df7e7": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"56debee9e05a2d93570a58754bf6ff869c0f44c918aaf133c04c1f835e6c0767": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"56f33e9ea73053e63a6125b9ee001e0ee65bd52cd1ea7efbb61b29d39cd74bc0": {
		E: "png",
		P: []string{"Laser harp"},
	},
	"57892e11d73a52935fab1d6b951a5cf08192abb5caed19e4e42dd57ca3bcb99e": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"57c2f6fdc7d9dcee80676cb69366d9cf65bcc3ed9298d60586c1b4c11e52f6eb": {
		E: "png",
		P: []string{"Seizo Nexus"},
	},
	"57cd6fd5abc06a7efc1d63f20f27ea2b85bd27e9cbbff297cd19032fa8c12ed6": {
		E: "png",
		P: []string{"Starbie"},
	},
	"57dbd554b38508d0e5b6e0b3d3b06eaf4d8c3bf7f324e5c9813cf913b5abaac5": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"58cbd11a4dffe4736be9dbc579204b51b7df8881990aabb267cba7133ac3bd1b": {
		E: "png",
		P: []string{"NFC-HackerCard"},
	},
	"593c5121c79b6336121cc33e0073ac180b7cbad0f2deed154b951be003aa7291": {
		E: "png",
		P: []string{"Starbie"},
	},
	"5963ecc44d24828e83e0f37df7afae658758531df563cb747180d0b7def6f697": {
		E: "png",
		P: []string{"Laser harp"},
	},
	"59a58dd58f87d8d8aced26970d9935cfbeed12a484fd1fe1967c151183ef4c75": {
		E: "jpg",
		P: []string{"FlippeFloppe"},
	},
	"59e36840b64913b50001b65b0a377a682445aebe6566ae1c3362a83f075842ef": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"59e71875d2cf8bc257d57d72c152242db4e2574c81ac65f61b25fe9abf73c997": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"5a4044795b9d2a5966de555cbe67f3e1ad1171d854163ab6df966343edd28e0d": {
		E: "png",
		P: []string{"Kryodo"},
	},
	"5a44a25814232d3fed435a164add6c8d006b117a5513695361f4f765d67f767d": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"5ad45cef519fa1f0dee49da050d7b8d97ea373bad29ce2a780f8b1ce342592df": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"5adb2ec56f19c9e880a5cccc51af33f3f6351634b06596260931e7d5062c37b2": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"5b7554a662312ba4ee2d3e5f0f1a509b5243be20b1c895726c037b2dcdbb802b": {
		E: "jpg",
		P: []string{"Reflectle"},
	},
	"5b9ed0bfa6cd7dba211dd96a7a87947943d001ceb0b33330982457f999840da6": {
		E: "png",
		P: []string{"C-Night"},
	},
	"5bb9b399f057064768023c71e6c4b57b628722067ac26b844110c89f0c78d244": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"5c1b2138816273e722df58f5bff522314c70f9f41259412ad85d78ab9acc572b": {
		E: "png",
		P: []string{"My display project"},
	},
	"5c2291e9a5fb064e521e25a37319b754b6f7fb536a3100df2d0d989879d1b264": {
		E: "png",
		P: []string{"C-Night"},
	},
	"5c90f8bb0b30516970365c8f79dd1f76dfcb1a1caaf17c0387c7dc0f70876ea9": {
		E: "png",
		P: []string{"Canard"},
	},
	"5c92907638e75e5593485c2273fc813767c36f71b5932c42adcf42af9fb0a649": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"5c9c8958161baea7e44beb7103863d41b97af0cfd117f09086c7b149165c7008": {
		E: "png",
		P: []string{"DJ Mixer"},
	},
	"5ce19be32abc9811f2cb2976135b0addf0c6a9bdc50bf58e3dc783c990c155ef": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"5ceafe4b726f337ac1cb43e61f5192a7e710f8ee90b8ffb603cc8333f82757ad": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"5d31879f60cbabe9feb0f7f6beec0066635e996393d26cad884858b77a875b99": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"5d7098733db69552f1c5ffddb019358d7e67a9e343f2b3ee36a2951a1e65da8b": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"5dc61557ac604c8c649ff165a8b1929b5496251eb408291b6163f8548e3d885f": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"5de441ca4b3c8f23c246d2f871a606a1bffe876d73515da526fa99d6bc0aa123": {
		E: "png",
		P: []string{"Calculator"},
	},
	"5dff8edd6b590bbbb3c950ebbfe2e1eb5d5d140ab6fe05f935b64e1910fc15a7": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"5e4b3b8bd1789c2920c11d0eeb0e7fd3aa322b0c90ceefa9ab9517b0c57b84cf": {
		E: "png",
		P: []string{"simons_bread"},
	},
	"5e795419c8bd9d808f361c1250cded65fc10ea4a58ba1d139634613e5e43ebf3": {
		E: "png",
		P: []string{"Calculator"},
	},
	"5eb1ba9efb9ec1ad40de329938b928ec88276dad09da6c35366b6c4f3eeceed2": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"5ed1ca1b1943a753faffcd603a65b7c4b80a812bf2fa40d5bf4c39c89f379cf8": {
		E: "png",
		P: []string{"Orca"},
	},
	"5efedd67859a2f0958b8030a355914721ae16000266223a1d5ea27318b698ea1": {
		E: "png",
		P: []string{"Calculator"},
	},
	"5f08a2e4421678413e1cf1675c1838cd9506a77a55c0d6aa3733a4beb4349b38": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"5f5196ee303ebb8cdfcc6c247ebd7512f1044a0bdc3743f248dd584ff7a97fd6": {
		E: "jpg",
		P: []string{"E-Ink Cool Badge"},
	},
	"5f5bc15d636d81b4dcc3118dadd34a4db841245c7e500ddd42c1bd5a27551ce1": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"5f5c577e5ba7ee1437d18baaaebe789e6a42a9e5ceb7d527a97f779ddabc54c0": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"5f60fe3e4a5289e447354cd9c42ffcc66eb3de1121b49dc0b45e25e365f25d14": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"5f67379bb15d834036d434d56eb3ccf30f5177a1542ddffb3620663ac71aa33f": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"5f78e7f32828ca3ef1ae4a8e9b33de15254c301bb07474dc8f55c5fa5ffbdc91": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"5fbb87b374370383b83d84451c63a28afb9a06be655aa03fdc7ed2ee140edbce": {
		E: "png",
		P: []string{"The OG Keyboard"},
	},
	"604f88157d8cfba1b94bba0e389d05851f0fe7e472873725e813e0015239b520": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"60ab3b71262e46d07d406031b68c5513ca2eabc0f80cb83c0dbb795296906847": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"610ae61ec5888425b29bfa53b2568989940bef2dd1a9585bdeda5d0b41e1e82d": {
		E: "png",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"61388d0a4828528001e6c922482e0810183ffd3bf73c4e10d16d5baba333a6f7": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"6152b4d2d3b469fd31b4daef13ba0de909c6af598080e0e5e22eb3b05bdd7d75": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"61691611c53560e9db70f4c838e5b1e69d0913bbdb3e24811f41aa1edf4dc399": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"619936431777a52261c9d0be0524b3a699527c0fd02ee9e69c9ebcb6ab32ea25": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"61a4ab6d812a4b8bc6337f8c6084ecae265b8d349b6e6cbdc546df28216f9c45": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"61f5d4c8d99b2f07f06988b01334c2d7aae21c37ef2107bf299cd6a58a759ef0": {
		E: "png",
		P: []string{"Keyboard"},
	},
	"62b8e554e6b9b964f3565c49869976683b827c6ba228365fb0895ff10ff85cbd": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"62c0be98db877b95bb180df03ad4284dcc214fc4c614682f32f49e7e7c89c99c": {
		E: "png",
		P: []string{"Pianonet"},
	},
	"62c7c88a1f4f306780471612febedfe43d7cba228cd33ee340ec7b6412ee2097": {
		E: "png",
		P: []string{"Starbie"},
	},
	"63345f23bf464f69c0ccacde8c0fea6806417b2c1f04ec291740a774b6f414dd": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"634e81591808065a6699d576000025036487dfb29fa598d59bdc111d54282c93": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"63725b6c9abc828863a34ab00e77cd427d04c95f78a338175db8f9e09b64f059": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"6390606ae700a3dcde433d38023f1f7d940db85f7cd6f5b615f3e7eec068774b": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"63a591b38302ec9996e3ade281999cd33f06f161c73ea92aee65737170e36194": {
		E: "png",
		P: []string{"LoChord"},
	},
	"63b1ecb5cd922151a937cc5689657430d66acb7dcb13987ed0e7049cb8124f17": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"63d5c5c7db48368c118da154782ab53f2f5cbc62e38ffdcdbbb285c71add9c58": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"6416de66397ac3545f2a03b07292dbf12581b5b0cc102a7657c5de658afca07f": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"64597a558162e8dbdd791b9779eda48339a70ac27b066f5668e8bfa6ba80f7d3": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"6467fe4aaa7f39737830bfa0a510e1265834de9f1fd080e0e80a031b7c864d23": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"647109ea0630a3dfffa38aa28b09a7c3ab5e1d5224da391c559e49a0cc06ea2b": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"64d2c0da1fea3a66d99e073ac20c562503bd907fcb07db5bc0926a19c247d5e4": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"64e4efcd0bab4af288d6500c57568bc9dbb71633e4816422c467ef63ddb736c0": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"651709e5900174571de004a6e15dbd10152045b6bd140c2fdb90e4dc71df6cf1": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"654984d6c733468a68a5eae912d8296bc691849972f2991d6a897e235aa85250": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"654de5daa93807e02a578d690533e4df153e622893f8c69b017855fba0278a23": {
		E: "png",
		P: []string{"Starbie"},
	},
	"659f4e0860824636ebb5ba0caaa10285ef2b0c85079ea1626b05c8c223d102d1": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"65de21ea76af34df536da241d2c9c45543063ee663f9ed824a13aebcff97ee08": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"65f2f849657f8c8d083b3d8413edc8847aba632ae7f458f3cee547bec923e12d": {
		E: "png",
		P: []string{"split_keybboard"},
	},
	"65f387fa511631e9e30cbebf843f55e61d2b21b4ee671c99fe23bed1a2a39c07": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"662c64544d28b87d8344741fd8874e18a243723833788961b84efb078b0ec91c": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"6646dfde686c7eaa10e809ec9c5a5516530c34fe66cf2a8d06248c97d7c61b11": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"6659688fddc5e163abf1a0b77c87b0653d1da195a0bf52a3e49ef1db2e4b96a8": {
		E: "png",
		P: []string{"Folder 📁 designed  pen box"},
	},
	"66779a6889046c52a0aaeaed7d57bdecf0e7771b914ddba01226c506845d605c": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"66a3e9319184e25bd9568cecbca47b56dd59b5ec74711cd7e170d77d678561af": {
		E: "png",
		P: []string{"manual printer"},
	},
	"672003f6c2fcfa74f87d44fa4ebc19756dcbc690e31dbf8ecc9a35febb7ae957": {
		E: "png",
		P: []string{"C-Night"},
	},
	"674e6fd5e2377f5d484868dfa627e333676a8106b4b69db3c15e7f81c730a227": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"67536d96537dc8cbccba41e2dadfc790d66dced41d18f4d1726d6e8500e01ec8": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"67863abeefeef3811bb5fdd2b5c1549a5903123a26dd55fbc84aefd199bc7645": {
		E: "png",
		P: []string{"Aegis Core RP2350A"},
	},
	"67927ccc0d3cc80a9af52f99a9f5e60aaba25e298df76f1c008b4dee79c38f89": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"686a280bebc7f01bcbbc06deae5d92da42bc1ae2bc394ce299c72b0314791d7d": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"6870d76235a4c2e20029e164184f3794a1156eb0cbcd73263d68b5a1ae4ea926": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"688a7344fff309700d57d9b761ca0cff62e15d223c64e9e47f779b830148d74e": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"68a5a40c1bfc0746c2aa69b77991725f0629188530d411866b7a2ee494c790ea": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"68c356ebe8d7a159f7c8fe5de5837496d46f669485f8ce5ef32b1c5159ce77e8": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"694e665e5598c9edc3e52ec214dc46b593ce034623e9531b051f90bed9c73571": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"6968d32977dcdd2f330fd85f9ec074a59ed45024c636456a63041c54a73da499": {
		E: "png",
		P: []string{"Matrix audio visualizer"},
	},
	"6981e9343ef9cd2ce4956afab84c32cb9fe68b03d9e5bb2c131550f4eb28b6a1": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"698f47c5bcb0a10c03ddfc8f8e81bcebd4f14dde87929ab31a39f10572dcff0d": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"69d3403c8c5a71c11e14605a1fb59cc71ded690cf79221b2f47e1d23d11457b0": {
		E: "png",
		P: []string{"Canard"},
	},
	"69f574956451ac30ef146409c481388b1aae1b7c3578a7fd7ef29dd78ed745b4": {
		E: "png",
		P: []string{"Meidi"},
	},
	"6a301db44ae243ff829cc60bfa41ce448c28d116f3b6b4138b2dc02e95977e24": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"6a91d1141f46031149b4e46775ef081afa12beeb767f7e8372b58b7d21dfef01": {
		E: "png",
		P: []string{"LoChord"},
	},
	"6a9c155eff27627a806675134d6fa6f25ef737c5bc076454672b0e53a7281074": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"6aa9266e304183ee0b3c49ca4e57b938408a1f59491b9ad358e0431a9a5f8e14": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"6ac5be58dc41709a7d97bcd2cb834b5115158bb282003051dbc67d3f86d98e11": {
		E: "png",
		P: []string{"Modular PI HAT"},
	},
	"6b7a4939c5ba1dba84bebd5063814679758035ee42edf8c938a01363c4811441": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"6b7e3f8d4f9b828fa882fd0359234aa7fcd10d623814bc7d3f5ea3e4a6a2e844": {
		E: "png",
		P: []string{"Starbie"},
	},
	"6bbe3aeb363529dbc6b7caaea5327c2de68afa7138df087cfe724247ecdb984c": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"6bf384cfc8c7eed61133abf87fe9b2bebd8143635dd44147149aef359118f6a9": {
		E: "png",
		P: []string{"KeyBored and KeyBad"},
	},
	"6c6e136142fc868def113a1f668f8b6f15c6322055d502ed6066deec0e462bda": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"6c705808a2dab54a63b3c912f7e8494fe44f5f4c9599de3b24e9e322c6222119": {
		E: "png",
		P: []string{"Bag_Tag"},
	},
	"6cc1112d91b0d7845a443fb27c58f9ebc431dfe42b313e9ec9ce0cf14ca01f1c": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"6cefa3caca34e41bf9d76f2af58a6a5cae954a301c3497a4be36946b54b2e105": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"6d2b7b56f2c1f828c18e8e9662fb89569c1be48278850fcb6918faaab8fa2a78": {
		E: "png",
		P: []string{"The OG Keyboard"},
	},
	"6d453528aa40b07cd574afbab2a435cde0c130be824b24725a01728a7d894ba0": {
		E: "png",
		P: []string{"Meidi"},
	},
	"6d464650abc7d9898c1dc676bc7f4a3ae91224e1bd78b0f5621a8de93d2beeeb": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"6d466d35a612a5970a6ca0d424aafca55e4e1c49879fb140571002b25542a0cd": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"6d5a0521cbaeacfc11bef6da2cddc2107d9c0c0db681ed77012485b27649037e": {
		E: "png",
		P: []string{"midiboard"},
	},
	"6d6674c6031c4a610801fe7739089318a0bf9b324dc6b37c8bd9786cd7ec0953": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"6da67a2be1fb2e21a4118888bcb88d2ff5e1cd5220f2878c16bb12240fa39d8d": {
		E: "png",
		P: []string{"Starbie"},
	},
	"6ddf22d3228c91899e877d9d608232be8497eb45986495268938d23628e04784": {
		E: "png",
		P: []string{"Oscilloscope"},
	},
	"6de4ca581f33ee4a16eca4e83d8e77739630f9de33523613657b543040daad46": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"6de6ca2c661ee9a07565b701212b7d6ced016b22a2409f90ade92c4c00e69219": {
		E: "png",
		P: []string{"E-reader"},
	},
	"6ebc23572b0a72f8bb010a7c15ce86d5bb0b8879ee985f84e3b131a5975253b5": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"6ebc901263b3710710c62f7379993652f702b379206107bc2cb8670d615e63d9": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"6ed445bc517611fff1b37e2e9ecea0a7e924451f6c4c9068852435e9e1072b17": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"6edf55ae288037e23621ae9a4e223ef866c520c7e187ebeae5017628c5cbf09c": {
		E: "png",
		P: []string{"C-Night"},
	},
	"6f0d7ac874af24061425d58717619aaaa92d021285eaa55099b36fe07cd0984c": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"6f52ababb7a85e20a0b0eaa0f4b132525c9fc52be9ac267e3ddca3f65b757db8": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"6f5567096e41acb224b1da7a0f434314587cab870fb81b7ba34e8a19cac73f55": {
		E: "png",
		P: []string{"manual printer"},
	},
	"6fa67d785ca867297fff8e1631abd936dafadb799c8a5e306393afcc86ee56f0": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"6fc1685584f3105019576507f3c8aacebda17a628864004aeaab98b3b0a7ff43": {
		E: "png",
		P: []string{"RPSBOT"},
	},
	"6fed9ddac41bc0f67eacc8a61731345b69258f4c4fd83a8e3d67c551bc221d7b": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"7047cd886e8bc638a49ec0b3ae713bfc666a3e6bf37e6e5e71e32b3724877c27": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"7057624d96cb13288d6354087f171643bd0fe65070a604119e02ccf5a99094fe": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"708082b735fa0335a4a90ca5365b2d003a9678893ef531f5910a1f83d48f5500": {
		E: "png",
		P: []string{"Canard"},
	},
	"709f50794de614a2929b9fbe647dec3a3ac598e39f8bd892ad1f3ed90278775d": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"70bc07021afb2905cd59719f9704b6973ef89ba462c3868b860f8f51cead61cb": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"70dd69d388d66de17e0c5160ca56b49930f21fec8577c7907aff7c8ff7f160dd": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"70e3d622ccefbb12495f9aa04d9361ff26ad0293687726ad21a2c6be869cc7e2": {
		E: "png",
		P: []string{"manual printer"},
	},
	"711975a71d275242636e623e559e3fdfcf85250d60a135f5a2ff97c1155c0e23": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"720eb85c462cc7b1952511563ced6fbec938cae90a6f98c76d529be066b9e202": {
		E: "png",
		P: []string{"Orca"},
	},
	"72395027d76701fb68f82059e7f6456c3a8e96b63dd438d6598cac1b62121776": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"7274c53a3b785932c0b86fbb815c19dc2396aa91adf80b523d1b5a0771aa3546": {
		E: "png",
		P: []string{"split_keybboard"},
	},
	"7290c71252cc63ba7c118aabf3c35bce7bd08bac913079e32b49352cc59d90b9": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"729a276a1380976d94a58494fd03df927ea9cc8c4a25067dea3da67cb9d00a27": {
		E: "png",
		P: []string{"Orca"},
	},
	"72bde2d7ed949c62de31336631e067c8c301f3cf991d8a32070f1a207c47f5c6": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"72c47b9c7123d7d9d77574e801a1ae83db7d26e2f865ae5cf9cb4a9d4eea3eb8": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"72dc35f9f9bdb2d91bde31b483dc7205174904fe29a7f1b1ce23d5e662c502fe": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"730d11f706d9018113fc56749993c1e6980770db02c9aaa9505855f7192b5a5e": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"7384763c8ed1a9893e0a0dc5041b4ca4d39419324e196fc6d888bde2285e447f": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"7384e9713a5050485c7ab532cf3479447d65f2a06b7a3abb592159684535ab9d": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"73e0e622e63a5bb392384607085174f5dd89a57771a43c6cd7848fe7fd13c9da": {
		E: "png",
		P: []string{"Not-a-block"},
	},
	"7437d3d275acac3f2c675ef52ae3c179da5fa771889d0705d63e7666e441fd31": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"747b1e20670ed62616a347306557969fdb0cbbd0481a39cf7e5eebc563830498": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"7498ef04c30d17f44bd3d2f9413bf37bb47993436fbd9378356f7902b8f81219": {
		E: "png",
		P: []string{"midi keyboard"},
	},
	"74bf030df7db6723df9b8418d9e142031642de3fe623f613df4ae13f68870ec0": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"74c3e8e85b12cdd933a92ad98ebcbe89b47869843021cdfde1248e4cfc285c54": {
		E: "png",
		P: []string{"Keyboard"},
	},
	"7529b1a2158bc3775acce7c00768d43ff9cfb8258efa586c7766845dee971781": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"75ccd6034afeb4bad7bae7f89e180bbbc1a9ca74338ca54d7b111a803e6a3b65": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"765fe3019a17d2ec0cca343856fd618466bd0ab592ad3db9207d9a7025c05863": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"76721205b4e468fe0a82ff987de26d9564b30a78174988b96aec2f6267e6f2ca": {
		E: "png",
		P: []string{"midi keyboard"},
	},
	"76b525f85dd906a65533e082a65140e5198e69f8055d5b98428a24a1b907bcde": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"76b7d03d5e9e92c00622969b537d8bf0ef21805664bbb637de50277ecc5ea611": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"76b8bb953727882c590fef82232d90ebec1c42de17c4a35dee9d92a82fd209f9": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"7736a6e8dbb5cf5b477a8de7bd9bc68753f1ec128859b93f7d34c6d946c19fd8": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"773884f56d6e192cd6426a233023f8b9cb40c0a477918d26e324c4c1c580dd78": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"77820b3558f21155a025e06d4e8cf6262972f74c0791b229ba8fc9ec1e772f45": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"7797074b2af0e3ad759455480dcfc3a970d421c686e81692edfaf8e0df61779a": {
		E: "png",
		P: []string{"C-Night"},
	},
	"77ce48f7a82f5bb93f81b3018d570363ef12ac1e31e9d6a780cc8939b8855730": {
		E: "png",
		P: []string{"E-reader"},
	},
	"77fc6a190d52f92e453c526fedfb56760970b35133c38313d27530db2ed8d625": {
		E: "jpg",
		P: []string{"DicePopper"},
	},
	"78a4e0c1d2933f432e634f00d881c6b7851e3da9e31a0edd694f8623f74a2850": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"78c0581afd54a64b52a8cc7100f3d3066b83a18800979ed85b5da6949f7f76e3": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"78d1750347cb4689d999d1786b2ee3321328e193ee7c725ff441081513968b74": {
		E: "png",
		P: []string{"split_keybboard"},
	},
	"78d464b592198776f30301a39c6b9d47cd582f76d56b37053154219e7884a92d": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"791b439b13f518ad201fc94b524f4d5db036d6f2f387cbacda6b1c07a210e594": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"793a32234b4ad1b8a20cfccf8242955e841b88faf593daf70f19fbdcf14d0e96": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"7956281f5cc9a28db64203196d3e84126b2818e21c5c3ad3bf236a3682a98cc1": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"79753de6f0cb6c7b308777399e233e9f93c3b7e976b7a75dfd62afb871994439": {
		E: "png",
		P: []string{"Merbl run"},
	},
	"79785003160c46ea479eb847234652504532d2abcb052df0a1cd2edc326c1fc2": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"797f9e4b7133e18a07ab193b5b51523a144388d3f1ff888f411f75da064075a7": {
		E: "png",
		P: []string{"Orca"},
	},
	"798d9363bab2cea9c1ff41b8ea88ee49221e09ebaf885dfc4c6599adb2e3cba7": {
		E: "png",
		P: []string{"C-Night"},
	},
	"7a54d065b7e224184944a46735f85a5503b397ada03d5d1d2c76104a25fcf84e": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"7abbd9fec2f5fb9a3b147fa428e5bb3b8d27b429a2d03c4d2d4d479aa4238b0c": {
		E: "jpg",
		P: []string{"ClunkeySound"},
	},
	"7af427ff9bf67f1ac201a9e079712499ff04f5c2344b4f1ce80f3cf37d3d9396": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"7affa1151f980f4717ac83f4ca3dc45ef93a215f1481df7c930bc4b4e21e0484": {
		E: "png",
		P: []string{"Calculator"},
	},
	"7b3e235387621f202de4fccd47b6d81bef7e984620ff4a2d48114c27a5c4b6cd": {
		E: "jpg",
		P: []string{"FlippeFloppe"},
	},
	"7b815f74bd580e6a4d1417711db7280454bc28d055d6d8476162858256e9ac05": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"7ba96996ab964671ffbfe5a6a608a446c379839cf3f2ba43b9607ba6de1bd164": {
		E: "png",
		P: []string{"Laser harp"},
	},
	"7baed38ce231e528ca66107d5ed7d5299ed67bb2c05747d80bb7854b83c0ec72": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"7bb103de2bbe17b3383ab4289e633af7f1844c84c28952cb598bff3187ba46ce": {
		E: "png",
		P: []string{"E-Ink Cool Badge"},
	},
	"7bf68015a8e8b8b28395da49fb7eb67df9ad167f25ab9c5fe0508526ca1496bb": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"7c606af5f7a7d5b061927cd659a42c61c2267c03c85e54d561d35aa0af320d7d": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"7ca4707ba55b5204d1b3bef5f10f38d38604c02c65ae156b863db38f8837a6cf": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"7cf2655d7e9ed9262ecb009645c02bb32e7d18ab42372a952303bddd16c9162b": {
		E: "png",
		P: []string{"E-reader"},
	},
	"7cfd9a60e52b09cfe75880857f9d116d65f653ac227ec1013b724d2932398755": {
		E: "jpg",
		P: []string{"ClunkeySound"},
	},
	"7d321c581a128fbd893e899ce8995864924c2e45e6b349bff502e969b0cb4011": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"7d48f6db039d802fdc47cb924f370b60e5b002fb8d40fa5b8998c90286043bb3": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"7d8442dba69248a92c94e761da1d8f518526353a793d593157601be40194e90d": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"7daf64007b7f1f17dc9551e3aa84f77d30e6af8779cca045159dfb537c6ac932": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"7db8640ea0f41a8f3a7c82285c128bc30f2b38e7d5848f0dc8568da15edf537f": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"7dd4518360c0850fd884d72e0805b3363b78dda1d6b5e0f81103c03f109b19e3": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"7e1deb3495d96635b1a764fe4e89495ebeadb9be4db10a18878f7e183d9fbd6c": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"7e487c6625c338363122d3722efe4c736d74ea7dbc60058392ced0c85722d32b": {
		E: "png",
		P: []string{"manual printer"},
	},
	"7e594a7011fc543e123ed70248a5279a95c1e28edc31a4715bca7324b3567145": {
		E: "png",
		P: []string{"Matrix audio visualizer"},
	},
	"7e6474da00ae61b51277adc14eaad897c6dd87116c0578669f0d4982461d34da": {
		E: "png",
		P: []string{"RPSBOT"},
	},
	"7e6f95be77bea47f5202057126684dd43daf8e3816404dea4ccda3149211e0e7": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"7e7cba3ecf53e3551e3c747dc3d54981b164e9d2213eebc5f8b83d75693f497c": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"7f46a00dd59701100e5f4e679dc786a8637b48280d32f95107bd42d68a1f2cd2": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"7f7100ca468d609eb0572297af0fb0e2626e56f680b005da20d6dc9a433a6387": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"7fa8e10721d5f30d85f62472efa2c73d33053fd2f89ddd30cd0d700604180dba": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"7fdaa28838b01046559a356d6cae37007220c718e7233d798e95f45be28fca22": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"7fefa94a58defe86e856a764f7db013d7c88fc3012e8d98d1e41d95716a3de48": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"8017132c263bcdf848e1c669d8e99b78b50b01066aa4a6211ce19dbcefb2dba9": {
		E: "png",
		P: []string{"RPSBOT"},
	},
	"806efa4b066476e9be93b66f8183e15841135c97d9746058a05eaa85efcbc4b0": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"8072487ed85ae701838df28bc2c0edaff157d8a09262836d657df4285b7df650": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"8128d235008e302a6952761feb138110aabb7290d1d6449340f37f70ab390997": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"814139d148a4dbf0d5bc502655dad2fcb1ebec78721384939fc314818a9d5a55": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"81636b0d34d84db2c7da8a78a8948805a368df57500cc1c7256f8ff596b7124f": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"818c4c63aa857568752a97dabddb3d097c5bf061282b45f995e9a56aa578e280": {
		E: "jpg",
		P: []string{"DicePopper"},
	},
	"819f7fc0f1e5ee50bd6bd0413ad9fad17e28f4d35a140cc9404310980b78dbd1": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"81ba23f1f240fe6f6f5bb5e6eec27c66532c3b006e88f88275c4768a6a11b6d5": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"823703745dd38bf8e9a5ebfa19d6c657ea6b4a1c507b3dced71dfd75da9be5bf": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"82730511661656b3dc37e09fe9bb6f844a88add3aa228d9302600aa1e05e3397": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"8285a941f522ec059b4c8f4939a9cc6298835693ccc06a930638caa6f47d3cf3": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"82a648e91fb45f3afe5a9bc0f0b3b819e7973a5084185fc1405edfe3da2e34cf": {
		E: "png",
		P: []string{"Cloud_PCBs"},
	},
	"82fa472021c5c0bc7a19e7596ba8bad6062cfb79c1e093c45897a3b1348f1614": {
		E: "png",
		P: []string{"Laser harp"},
	},
	"835588d89f3bb5fb223fdd10d8845607594c9ccd6a0696fbe9413025822640da": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"835fbe23d90f3df44b7c91ab57fa6567aa53266b73e8e2dc199d690c87b0fc09": {
		E: "png",
		P: []string{"C-Night"},
	},
	"84aad84a0e8f2c7d57be4b9ab0965fe1d09ddf5d4868459a894475160ff0e016": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"84b5c2a9b224ce31fe62632b3f52df5e59aac00276f64e2e3ef865d4a0925559": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"84ba786dc19cf9e333f7f49c1884d84166521d74d81198471c9d559a23acd6b0": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"84e0fc6568e8573489eb9cf787495ac1aa0dc8204227690b08c46325e6a28da6": {
		E: "png",
		P: []string{"Orca"},
	},
	"84e6eeb786d3b1035f112056b451145b559386767f00428fd1dcc950dd584eee": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"851db1511884b9281d8832713fca793ed219803c8d78cc6ccb2d3e70dfbbf2d1": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"8598b25f48ebd29bf5c250636d8e6cf05725e58bbc8ac4db42c5f95d5b493cdd": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"8615cb47e88bdc6bdb3e7ae703a57d9890cafa6916276d8311dc45da660b74ac": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"86611ee0f2fac7c8cc0b5be36838ebb2498ca99205b2088cb5aa5ce495e9cfb8": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"86bae0aa2bdf2f766287b484d509178f2c64be657235f8ad587a2bd0eac9c91c": {
		E: "png",
		P: []string{"Kyuuby Deimos V1"},
	},
	"86e1e6c1796557a729c0d89e09ae98c88e7fc519c20347decdfd501dae1408ff": {
		E: "png",
		P: []string{"Jackpad"},
	},
	"870b3780b60d8ae316b8e5513cfa25225300a6129bccb2601a7a784b8faf9aa0": {
		E: "png",
		P: []string{"LoChord"},
	},
	"87232cfecad30d7679c9de1ace8f7607b66f57461ddcd5f877bb5e2051e097b4": {
		E: "png",
		P: []string{"DJ Mixer"},
	},
	"873a86bf1af2fade6a45072ea3cfaf5aaa634adde6418f526042d33dc3b1a085": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"87bba63f31a43231100cc48c28f3c8635293be7c94328f460aa5741d3c3e3ef8": {
		E: "png",
		P: []string{"Tetrapack"},
	},
	"87cc900e7367bf0049f531838f0970cc9f21672d9187c32f5046bcea4e96a6a3": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"88aec7ef9b88e6cf4e7880b823adc831bf4fc598157307615b34fef435d6a7fd": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"88c7ca94f30f8478c32f9ef6a9730830cfb64225c2f64653c49dbc9f6ae6be97": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"88e7544ee988dc3236e0ea7d6886aecc691aacd58135918e845dc33343d2dd50": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"88f916807607731643c825a136ef1a65d13d2d3d17a465317b561cb162190975": {
		E: "png",
		P: []string{"C-Night"},
	},
	"890f119e9a70fd661f009787ccc2d7f70d11bd4213ea9573b8c7dd22b07559d0": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"8991a589e847d787607cf602837fb4a71c220fcc65ee503f038cdd345f8270d0": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"89e45ff3104dbac26b2bcbc79fe4548e49cadbf386429ffed8f4a38bcaaf1722": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"8a262a72b5323449caa2b1ca9dfffe10630ec4ccac3e9c287c549b4d77e1198f": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"8a4483179c37398fe07b51a27794f4f85859924b0721526cd13809a3e308562b": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"8a6413abd11a8a3d1cb8e49d319bbad11d60420f512e86f9c21163a4db2824e9": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"8b3b19baf8b7603b7f6d76e070ab8c24c377591e58e819dfafbebc0674035694": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"8b4108e43c131eb23d2329fb647ce199aba29c8a576b7646532e3aca0b891fa4": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"8b806b2bfa8774e0c31d3ae11f77d40cb9813502790c9047cae14ee5602b5a6c": {
		E: "jpg",
		P: []string{"MindfieldMania"},
	},
	"8b821a6524dc7dcb6a2963652f16c3a030668620f6997abb7e8b149b1d808baf": {
		E: "png",
		P: []string{"FlippeFloppe"},
	},
	"8ba6cd6f7d7a1a69f0a9c6e16a0b32d8c1e1a71e8882e5f1489020666cd0165e": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"8bfd284750fcba27272b44d14a9622bab46dd34fa5ae4d0b7785240098089631": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"8c641bafbe8c83fd33e4ad50a4ec997ac021f002a4479501bc95ece06fe51c54": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"8ce2565772b291148e2f710589b431e9a3c5f995d61a637a94f1209aaddb381d": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"8cfa7425bc05073581bf40ffdeefc19bee0571b9fe2ae858d316e29a17d7ece4": {
		E: "png",
		P: []string{"Keyboard"},
	},
	"8d15160dcd6876eb6abb226a32e684ee0c6cd30c7babb4db13305691c6e5c22e": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"8d2ea83be719a7666e916b1911ea9821016f6c4ec23c739229e86536dd6384db": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"8d50c25ee0c9dc48c8583722a98fdb1a4b848d6d0b3e5b2c86a9e36e0dfb0e91": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"8d5bfc3cfa6f394e9129bc35f5520d4d1a4d3eaef05c183c51850648bb4d2450": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"8d6501180bc0521c98415e0515b79441f3644517dce700f1184c325420527089": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"8d68ca37dade49cef96b1ab9e07cf2675f0d21aee2498c49420e66905faa0838": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"8db5a755c798332d64e6bae647537ffe31155df5c4be854815838ef9d204aadf": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"8de79816b7d0d00ca68017ae364502a5d0ee8923a5715c939d37ad8e51e5dc35": {
		E: "png",
		P: []string{"Dawcket"},
	},
	"8e15d706c355768e79093d73d544236a7eb75cb4329a9ee616c93936f0aa2c78": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"8e2ffe73fee8f7a68d1de6b243de98deb7233fadbdbd021fdfffbb6f28f970bd": {
		E: "png",
		P: []string{"mimimomo midi keyboard"},
	},
	"8e507fa567a24fc9b04687c0ee0c0a5b4802f109bc57c96644c053283e87f833": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"8e61a937d740ec44b35a3965ae9429d61ae09a013fa43635cb8c7e80151b3482": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"8f73648a4be7e2e897ca5ff3480f6c6b87d708e26de91cadfc54161e8df168a3": {
		E: "png",
		P: []string{"RPSBOT"},
	},
	"8f8b32eb985732236725684fc549cd6c0e09be248f0de40586bb01547071cc80": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"8fe8b455f55edd9317a249a8dee4178f300c86923fe684b594a8ffa658be3910": {
		E: "png",
		P: []string{"C-Night"},
	},
	"90473a33afa7dc60ae08df75035e7f6cc84f296e94bf113a67af2e07484d6995": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"905318fa9a6e513c89617708ca6a71df93537071e92b635b995a87d9720bcc4c": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"905326f36c9ed4241665a0e3ed286f18dce4f8947c7130feeed492df3d3b5e4f": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"9061c560f0abed508d2eb10acbacfbcc4567eb9713750d57369f05a1793f09a0": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"908a0c5f8967192094bcf4e2200f3c92001d993c05b70498d4fb8be8ced65964": {
		E: "png",
		P: []string{"mimimomo midi keyboard"},
	},
	"90a656650d1bf15a696dfdd3455f90325ef6cae79e29d92e4d2f435994743849": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"90a6ebf2f4b6f6783bdc9fa7e16f829a98dc7493e185f0e705aa8c5466af8141": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"90ff873a48c5caf734c5f6d3fc843fe6213ef727ae01fcd913f17bad3672b95c": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"91768bf3df0a8472e71bfd1f86da65b8e89f637e14e1547c10d9b0096cd29943": {
		E: "png",
		P: []string{"Orca"},
	},
	"91a3bec898602b4803eabb18cc5637ae3e7f7a729f52b68aee57fbdbf934f142": {
		E: "png",
		P: []string{"Keyboard"},
	},
	"920831e7d8783c4a17cc58ffec8f464797dd395d14f69f8156a08dde9f06f892": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"9224e4a4d6abeaccad0c2ab462781960d74fcd2f1d4fa8b7238b982db9faf3f5": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"922645152a8fb94825de3ee4606d5a55989088ab509ce8752b969986fdc45447": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"92401713fcb1a46b2a31e4beebf5c5df3dc8b44719163bce18a063219a1f2049": {
		E: "gif",
		P: []string{"FlippeFloppe"},
	},
	"92b9f6cc2a97097b892b7bd4604ec5ebf3ee2e2aaa1158e9bc49870eae2474df": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"92d633538fa0f2638f3ec7b8f1ca3eba17e138ee869658cae9d1dbbe8beaf6fb": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"92e1e97e758e35f51be543a94a41d213fbf8657317144fb717260c2f3bc62d72": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"92eac0b836f988488424bbd5d14c9bf98e44797b9142b5bca3d8e198c40f2b4f": {
		E: "png",
		P: []string{"Orca"},
	},
	"92fe444a0b7be01cbc768ef116579e4bef83033e33f63cf05baa92957a076a78": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"930fb38b07e607483e02d13a8248a785580a291bf395f71046d481206e152faf": {
		E: "jpg",
		P: []string{"RGB Tiles"},
	},
	"9378e917da0d9196f0d70ddb1bfb49d52cae58550e6084cfb38c0a9c9b66036e": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"939a9e985cc5e57402ba9a1b9c10ff5149693cecc932c64490830691abd2e73e": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"93a65562ad6616ad37f5af382f16fbad82e231274f440fd65cee2c79d144e2fc": {
		E: "png",
		P: []string{"E-Paperify"},
	},
	"93d46f55de908344eebfbe18abcf051f58180e2fe56b543fa114eefb940d3312": {
		E: "png",
		P: []string{"midi keyboard"},
	},
	"946e76427a510d4348001abe8a293712e7ad60577f546dd20b03e928e93c534f": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"949eed004d9d9c816c541911bd52e4d651d973c1c2338e80fae15244359fc1f8": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"94c17cc1326599e7b964b34503373d14902d4cf465d7c2dce8734f95f8e8c4ef": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"94d206421187be5ca9225eab6cf2c55a04663b3acef65d72fb8298587183331c": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"94f6a0178bfd4564afd7d201f53cf85a45ea0d7dd2ae79b925491b93cd797a82": {
		E: "png",
		P: []string{"Starbie"},
	},
	"950e31109a39c8e8c1215a44cc8c09446fe9ab4ff45e136d468cfaec7ed3efb4": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"950e52b6fa21d194e69b41ba47af953a355eafc67db6a936ce72ac14d713375e": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"9527b85416b3c007e4ad15d811f38a84df73559018a0ffbef6d385fd8df9a434": {
		E: "png",
		P: []string{"E-reader"},
	},
	"9555c3c19e4cfb09c0623ce0acd879bf506645727604242f048f53528bc15438": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"95ba6ade139cd3f6cfad46b01dba74b8273f25fb20cb5dc4b7de4186682c5d72": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"95c59d99d8a7f8104315a2ae4e1e9ad3d2c699a2f7bad45454a34b3cc9dbabc5": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"95ce83a915942505931c7eebec8e6fd5944011605abc56f8808da142a24969b0": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"95ee1e76d29c197d042ffd1cb90e4f4aa6212e3f43d63fabe49ad576f93f9738": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"95fd8224780784d4141f475d02b7ca90f105f036ea5e348737dbf9218cc72838": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"95fe840251090db2146b6de646d36dbf1ac6f952f549fa388ef42a6ce8ec05ad": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"96056a7fe18674c0fe8ee8ab47a2d44022af3d90678307bdd55d1dcb27b950e8": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"963c8ede5bb589dbc7f1a0c1e530226e09ad3c18d9c39432589416365a2b03d1": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"96775b553a23df67629d4f137920a6a254a8a08fc6da6c08513a22519856b76e": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"967a16640ba8e149549a337b73d1c160a260f233bceed8c2b6ab543307352e14": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"96b96ec3d47b3084f0ede8f2c6dcd299e051d7290454e4f01740d3ae44ba0285": {
		E: "png",
		P: []string{"LoChord"},
	},
	"96ba9631d43aa164711abaf911cc868ef3dda280dd746927599868fa380c5325": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"96cc72b7bf00b181a9c15765efa8076a4a66e1a8918eebca2e4a446a01a825cc": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"977a7ab14139cd1ed58c4ee76953e171b65d4c716fb304019e01bc3bb8743fd1": {
		E: "png",
		P: []string{"C-Night"},
	},
	"9781694900af8cb7efb5c6f7159998ed2ebcb69045605cb3c0be983ee572ee16": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"9796b621fdb813a415b7b3ce8eee83955629d92a4c21e71d60df27856697060b": {
		E: "png",
		P: []string{"Orca"},
	},
	"97c06107245064602eff5ec2fa253462bd10d7f55cd652a8c2893a178f09222f": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"97d52ea04f8e0920fa86a88f3a15cfa53b644d028d0a62b5fdbede1712c25080": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"97f831c8d86a1856e348fb150038b8e9ebecad34bd841812df633eec0273f2fa": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"98231f8c798848ab5afd15fb9e4921c3686c1bf15339eb60fb14c7b4db9f927d": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"9a4c42c1cdb448a4cf9e44daaf6c6a8cd71b90d5f0a4d443fb44e5b144331e53": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"9a8edfbb64c3e5fc736f96f0a1d91e2e7b59924e3ac4458fbc47b6731e360388": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"9abd8ea7e830ad0f26bfb0f1f63bc23c4114b54575b430bffe5a77ad8c628d1b": {
		E: "gif",
		P: []string{"FlippeFloppe"},
	},
	"9ad69ef5f909f2f50f3919d9c0eb4e5960d6304247a292fc11947ae35b645577": {
		E: "png",
		P: []string{"Orca"},
	},
	"9ada79ac0e4e5e2bdf1a0041a2459a57b353ee756e5167004cef1cb580e45ae2": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"9af19c4e76b041d706d92b972b6f0acec580135010a19962c51838011098a710": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"9b3853ed3c599014f804921665cd57b72cdfa3d77fcd39c112c4f3d77a0211fe": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"9b523a76b8cb27986f813bcfa37c570ca9641deec9acad0c6393c592053ef39c": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"9b7eb227b5a512f618f46ea93c09e2cd8c10185650d539b24022003204b397f6": {
		E: "png",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"9ba5c5f2bc3f0f280cc8148fedc74152694ce318d2b603858721da5263b5e846": {
		E: "png",
		P: []string{"midiboard"},
	},
	"9bae9ab2e2e1c19b67c3d94f43e75bf338e44c751181e642aca2c63d7d401e78": {
		E: "png",
		P: []string{"Merbl run"},
	},
	"9c8a031d6d419c4b15b6baed785bef2f4b4ce7a526b130955991b786e9eb27a1": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"9c8f0f10c386742ac2be474381fa51d0adf9fc35695a28f3eae18c2f6fc99e9a": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"9ca620a8234278ae2b8e3c6936b9f442871781e014832067372777e051c0b3b6": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"9cd0c2a00495a90c139f9b33020237be581aba600bce6054d82c5e984de43b96": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"9cefbb98c98a077ace553496feebcbdba360afbfb0056990e0b159d4ab88cce3": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"9d9d927f4a6211a0476c35dd7a9ad4d0403696aaeb5b7335fc9ccfe1f4e9914b": {
		E: "gif",
		P: []string{"FlippeFloppe"},
	},
	"9dd3b1e101ac9ff60c2761957c3f54f5c4ed0e4aff1fe6f4d9c69c3bc26353c8": {
		E: "png",
		P: []string{"Canard"},
	},
	"9dec82e5b8dda09821c53897ef198567b3e23a263aa09f0771a94bfcce91e8ea": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"9e2216db59ffb466108e6d637511deb47d901db008ddf8e4585796ead7c6a891": {
		E: "png",
		P: []string{"Aegis Core RP2350A"},
	},
	"9e336201b3855ff22646bd63b44d4a72a730c6b2bc1487ae6ebd93796feb7904": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"9e431a6c51d11dafcd0fbefbe8c8f5057064daa5bb70b8d4a78391db64450410": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"9eb2cc8c6bd952b2f7f5798c1c570c5297c6732367dc1469b3b9a838bfeb8944": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"9ebb025ae5ebb754097e65697f569e54b18fb6d45dcac673f9764049198797b0": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"9f2066754442b41b25b0df388ae9eb5c7ccf8b2e4f3dba9dd6ae4336ac46846b": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"9f43f6ff26b7aa558f397aadd679b27d121c01ba7884581dd11e011e63ab45a1": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"9f5f1a270daa5b80e0f27acd24a313bdc514f41ae73f8bd4a67d68d5a8a7ebb6": {
		E: "png",
		P: []string{"LoChord"},
	},
	"9f75adac4b8149142d687bcde7ec730d170fbf115efc157bbd98cb254b21044d": {
		E: "png",
		P: []string{"Orca"},
	},
	"9fac2c33c0dcccf2ebfbd54d3fbe989625bf92a40299ce77b41d411e3204d396": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"9fe53465f35eed34f527b898d303607d6339301eca90cabfd63cb4b9bc8ea3cf": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"a01f1793acb59e22c26c0dd9556678e739f3b70f8d1958f801eafd98548853e1": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"a024008089d1e7a60a2dd6434b00e6a023c47f6a11c197438f5c8329b222fe67": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"a03960d3c10dd38fdb054e4e78723a5819695e8b9ca5cd1ba900b7f66e95fdb7": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"a03afa1386c05a5ec0e8de75f18540d54f23d81bc4226728c19afd8238e37ea3": {
		E: "png",
		P: []string{"midiboard"},
	},
	"a05a6bdf86a388fdca2ad79a17fbe1bcba7a09faff1524d76948c3a25ba8658b": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"a063892b11f03983fab868911860398be4b38684736070925c6a85e5675e7dd7": {
		E: "png",
		P: []string{"mimimomo midi keyboard"},
	},
	"a0826fbb7c2d54375f3e369258d15014a10321bc3b2bc668965894c89212abed": {
		E: "png",
		P: []string{"The OG Keyboard"},
	},
	"a0e09283ebf8bd675fc530ab1c6a0bafee2786da2f26e1a1f600402eda70f245": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"a1420540c2d0a3da43bace3e019352fa0ebefb43836d7b5a36908d8dc676b451": {
		E: "jpg",
		P: []string{"MindfieldMania"},
	},
	"a166e67facf4751f6fcb1ed299194e215e5ba3c67a76b49d8d56c80c121d8248": {
		E: "jpg",
		P: []string{"FlippeFloppe"},
	},
	"a1806033b4a1646fd90fd1f1f3d7ed7a23955e73d086e23bbe86c3338b3dfd72": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"a1ac0f704b39f98a9d1f75f4acfd2512752794a083a839141ccef57fe7342db1": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"a1d7fa0c06febde1dd4a70b09148afaeafaa07f91db3189927d9bfe0f5bee892": {
		E: "png",
		P: []string{"Meidi"},
	},
	"a1f95c59839512f0655ad1cb0c7c1896211e9c1c09b8fd13dd46ad406b3351ba": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"a26960d2c6fe5809779f6fec6a54a4209cad224a7ac81ce91622c4dcbe37812b": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"a2b4f8703b1efb4a4d5c56b25f6a8f1873226d50f1a29bf3e39b3d6a8bbd7cd7": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"a2c015584152df26f36445c9d3e86f91819bc86c9779e40db97782c7b8362824": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"a2c069c420eade50eb47cd6123839ff995277c01ca6314ea3af3ee70024d76bf": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"a2fbeb01ddeb6bf58a2c85ef5969098a56f17ec9dfe5bd3f0e5fbdd30fd2a889": {
		E: "png",
		P: []string{"Merbl run"},
	},
	"a34e6da6edb46b72db655e14df581da6dfd1c6528307e21ad08682a9d84eed37": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"a3c40d6bb91863e6eccf15a9fb1fd555d006b85e3fe11b60b447f7beed4e4816": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"a4374aa20585007982079da36393fad2bc0872c4656dd1ce49830bbe5a2262c7": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"a44766c1d743a603f169da5aa6c4c0cea37c39998e8cc5428ec6d8e901988563": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"a482a6601b61ffbebbcd4901ab3d6e5a81b4b034e9e638e53199872a6d98edc6": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"a49986ece46f677bfcca6cdf6a6781701fae95495775796f96c2b3be34270bc5": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"a529ccebeb5ae65e9c7e6ad64532cac5583d3b3b22b9f910704235203406feb1": {
		E: "png",
		P: []string{"Orca"},
	},
	"a54f4d1ef1476de94ca8cca3ce99b144453b5f1f25fa1600237888816225cea1": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"a5cb77086a601b5d8459b0fd5d8ad1d8c2e57bf8ffa1a7fa4e5406d12a485207": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"a5f56294688e9ad52233f9a0cd37adb8b7e628dc49673e06abc279257292f15e": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"a648bf189f20715d976230205ad71b21725ef533c7f90029b08cbe4af19aa6ed": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"a66324ab7459921537df42ef65386390c1821ba53fad9ed93e5dca6cfa8c85c0": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"a684f67dadd062554d6eb53c1d5c1d6e9901c3fda771bf7fd5e55720d40e7c44": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"a691e46ae273eb7c3b94b1b53fe8a2d66119a4c9ab6b796fd48f28eba8df2a3d": {
		E: "png",
		P: []string{"Canard"},
	},
	"a6d07fe3686d97a348144477a7ed779bdd8aa34b176cf5b174092cb5a8c8dfcc": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"a6d4921cf0da583b40e29ab797e3b3666bcd38b4812710e5dc235d03a533d408": {
		E: "png",
		P: []string{"Bag_Tag"},
	},
	"a6ff967034dacb0358705e12705e24c798d5c81939aeb3ecab2add47f4095a18": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"a7240814dd7ff17c5d5d4848123bcc8ea092d94bff729610457849d06a58ef6c": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"a725e07647c45b0cf1c3595a966317fff65937208ad80c97f8698ccb5f80bc8a": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"a740e91e3a1306ff8bec3c442f57fe2a3ca8d985b59c08eb6c1e66b61e5810ec": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"a78f75360dec0c94906acb96347973ce04cdceafd1da8290f50690abab0c15e2": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"a7b52179723d9ca8e47d9b24072f5a3fd373d42419ce035d465ccafafcd84f46": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"a85a1b663633e4a987c2327905586c1d07428e7bedd6fae7ff824e5258b9fcaa": {
		E: "png",
		P: []string{"mimimomo midi keyboard"},
	},
	"a8872d77c9a7f9cfe54ba2c2078bc0b6dd14db5647d592f4fa927b5d4ac5e3c3": {
		E: "png",
		P: []string{"Programmable Guitar Pedal"},
	},
	"a8f02b84c44b3ebe38f241d02fc2fdf21af28cc84fa05a28e669f37e129cc75e": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"a90d5f70b822b500ade5e56a811f6cf0a397f8e61e8a259fc1380522f4048acd": {
		E: "png",
		P: []string{"Folder 📁 designed  pen box"},
	},
	"a937ab56e5bbae221bea3a830e1a6a2586d5cde2957411eb50290ef43f2eac64": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"a9d6d0fce54962473616b4e51ed1d3245f1099fb1b4c838c83442d220efdc9be": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"a9fc8bcffad48ac41d156a5079587909f4303a235e2055371e95e33d67a062a3": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"aa029abfe209fd013f41334866398f0abbe565bd0a336c9a05eb08690c4b7db9": {
		E: "png",
		P: []string{"C-Night"},
	},
	"aa1d5fe6daffb36f96400cee42eec037d5b519888959b712630b8b816d9bf112": {
		E: "png",
		P: []string{"Meidi"},
	},
	"aa293f28910f72a569406e3459964a999a119a0bd1cd8cde4664917ecb00b472": {
		E: "png",
		P: []string{"C-Night"},
	},
	"aa5e576d04b24e994ba18d4d2d8beb87cd61ba6c5fc29a0d9ede85bbba6cdfab": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"aada6cdb1b0f93788984636882d68b4db4899307e459c39b598df6c156d68e8c": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"ab3d0eb84cf6cf48c11c5af0ab8c716def4946bdc1e75bf320bfbb681147c4bc": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"ac3482357ef60c2a64e43c1f815521516de9361c3dc679c4ee84ee4c94434a02": {
		E: "png",
		P: []string{"Smart Chess Clock"},
	},
	"ac4bedb59d794b5dc1329b933450d516129b34bdcb77a5d20103d5f0e3a9938f": {
		E: "png",
		P: []string{"chamabochi"},
	},
	"ac99d81bbb0edf4bed773e6720d0e160d701cc0d71c209a68afb595b37c3da6b": {
		E: "png",
		P: []string{"Bag_Tag"},
	},
	"ac9bb0ece02c96ebe87211937bc5217c1627ad1c6b7d659fd4de6eef0e9b71f8": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"acfe804288c728e691e8214f4278897ab70b6877811a5e901f6cb75d11018102": {
		E: "png",
		P: []string{"The Astronomy Files"},
	},
	"ad25fb907d0bf08ff8815955edd89b570c9e7f49a65f5ec7fa650f8f53f18ab1": {
		E: "png",
		P: []string{"Light O' Sound"},
	},
	"ad6191b270203b0768f814635decbbe9f7531458c96ecc3358baf0ac0cc7c8ce": {
		E: "png",
		P: []string{"C-Night"},
	},
	"ada1cf2cc75e969b671f2ca127522891f227464e76c855ad3c1e0f29cd3651f3": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"adf27022532de68d9a969d06787ff33ba081efcd56fa936d72b519c3a24e3ecb": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"ae2a455c1d54b1160f136e409365cdf910680de8d4139f0daa67415f889f4431": {
		E: "jpg",
		P: []string{"Canard"},
	},
	"ae62c39a0cfccd5d704048d1181e89fbe729e872fe27c1ac4d147a6d452d7570": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"ae901800d015bd48bbfbdfce02e10e7d747782d6403ebee2d37cae262c2bdb8a": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"ae9a3278d423a05b4e1e49e294ca0a71277a2be59536fce488e6c162ca8fba25": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"aeea98577ca0e89574b4a778b1cb85d39747c700b87ad0957ac3a92f87388244": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"af1915f9f29f72803fb4246182e3834c913a487e5529595564ed1c1d6bcb2383": {
		E: "png",
		P: []string{"Starbie"},
	},
	"af38c044dcea67f55509a61adf5cdfd4a5f307057f588d9b09344a2cc62050a1": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"af574276d87481bbf9982d4b228568bf6a24b3f3e946a15d214da0ef61c45a46": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"b00d9bd5be708021b7331800d1ba9225639345ea6a30c9bf129bf05b3dea83d7": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"b01fe38f06a82c2316a08d71199144e03321d4cc6a74ce640a58b9bb067b22c4": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"b040081b7b2726404cfe0bdf50c0efe81064d5b39169fdf7ee86d81f793d3d62": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"b04c4514e5a78b153aabd5c1a6a43aeddcad9a9f7d3034f977878e74ef36d1be": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"b0621f9fef17fc6282aaeb049c79fd1b949aa78a95b215b930dfafc7d512f292": {
		E: "png",
		P: []string{"Orca"},
	},
	"b078c88b3c9a11cbd86d603a15ae08c6bc96b16725a28798a6425a2371711c3d": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"b08a102d53ac3eac0a6e257a8dfcfa0490248ecc50a9dff72bff8d42ce72f2e7": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"b0b98cc8d7132107d93e3d342a18db69a4bf6ed5699594ddf9083671c169db46": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"b0d2f709acd949c5e2a4973027ffb28c8a9251c0194697caa9118c890da95a70": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"b13f2c78ebf99b1a51b3998b3de9a6e3751e9b84c4a24d6e438c86194fbd0666": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"b1c63717706ed9d1f133ee8948a0dd8be9bcca1cf41bfa7202ce7ed70aa855ff": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"b1e495c97b65a3e1cfbb653a1e1813df5fdd4e72552c52f5d7113ca88b94c4c4": {
		E: "png",
		P: []string{"Totally original marble race"},
	},
	"b1e4ea718a03eaebe6ebabaef6e2c593c0222351b6e7dd1ebca352ec334a3f6f": {
		E: "png",
		P: []string{"C-Night"},
	},
	"b1f385533887fd77c3230bf2acd10dc68e28e5f07365f585fe5991c92f7d82a0": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"b1f85aa6396ab7725eb81d9271308748b7af38a0fbf38a7a27ee5e561b3526bf": {
		E: "jpg",
		P: []string{"FlippeFloppe"},
	},
	"b1fe4e05c0697e754a5c64529da8a70c0ef498fde7d42ccf977d63bf72a61e2a": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"b20fb7291c9e7d2b7083e5ae0219a351eae3069db7bf60baff36ce0715025d26": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"b267fc37955d2f136f95b0a9a41d57d0d28312c420dcdcf28f2d4ef9b9043353": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"b28241c8bd6eb474757dd84a06a9f6ea609abb34e8f042c2395cc2fca9c780f2": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"b28f652b21025924c43b8e6e3ea4196480502fdd1d2eeedf49ae62f7904bb337": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"b292e0b52cf6c2eff1c10416ba831ddaa6754585707845e218f76254c79a1118": {
		E: "png",
		P: []string{"Mechanical Wall Clock"},
	},
	"b29e1882adcc621a57492dfdd49d6581d1a639ba480d7bb73f9aac044ca88f40": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"b2c7b6e6d93d30907b61cad3e1d78b9937457c8a8d4981b95f2d8071dc7b8712": {
		E: "png",
		P: []string{"Orca"},
	},
	"b2ecf3733945c4bf7c096fddb13001d3420694d0a9b61fd54ed13ff5b3184a81": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"b2f32fd18de563cd7333b657d0617532edd17a59e70aeac3f57259a721655c07": {
		E: "png",
		P: []string{"Starbie"},
	},
	"b3343d96e5c977b18e46768e71ba921ea5a5b3e825a1954e07bed27ab6b86137": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"b3560ebacb227006caf448851dc52fe7326d6d2d6e6fbd2ccb1a98349750567e": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"b4094be7da18185f2b27e641d80a7c065d224e58a3a02bbcb9bacd7a109c31d3": {
		E: "png",
		P: []string{"Meidi"},
	},
	"b428126bfd9253192a63e16cf504e1dff07a4081e8ca703d3dcc51ea4b882389": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"b4291b7b3b0893d94692184284c3c3088359ffaaf6497b0bee8827497516e2c3": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"b477a31745f2e770a0aada0e69c8bb09d8bd27d3ef2506e2c5a5e45a91c3c5e6": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"b4a7ef99c69e3f17423bfe71e4ab52103e41855b37f5241c6ec0e50dab8844c5": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"b4ad9d604a2f19a0e7745c66de5eb4ae82ca9fb2248bcda4ddb0f5981cb83ff8": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"b4bea4ad52c4a201e30beb32539e210a10bfc55b290920f215175c4e588b0087": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"b4e93fe0a64e5f90b1e31ee762148b87772b6d9ff3d65c59229573141552bdda": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"b53df282a538c273653b954f0b317ee2b913d7e6a30913ada2f21709c55537c7": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"b54685e82a2a72667be092e85fbf176529db99fbc554b99d3cfc91159c491c7e": {
		E: "jpg",
		P: []string{"FlippeFloppe"},
	},
	"b571e48a045f60760d733075d93092d958210747f24632e02925e15ab1ce7fc0": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"b63535db0581c10d96b573f7700ba5df39539bf234f320aa7e1378937f9d4a25": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"b650fe9d834e5e84636b12ad95091d827c699467a7fad5534baffc50ae1cba32": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"b71cf7bec0d9f113fbb8369ff2c33f7d19bcd51f0ca1ea5f545d1f2e8d011697": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"b74e4b175437515dbdabd8c603da0f5d478abd7ca0c6cc3ddd11c4b423eff411": {
		E: "png",
		P: []string{"The Astronomy Files"},
	},
	"b7979ad8bedd4b2dcfd17f4a6a783e6b67c8946e24a2c857ae9b4bd59e58814b": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"b7cbb8972ab6a3e24963af771a45af246ee9cc8c0af38f1c64d2d70b93d3575e": {
		E: "png",
		P: []string{"Meidi"},
	},
	"b7cc85ac3948940e2497ee4140509051e6385bb942ac6b5d81ae570decad9ae5": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"b7f853c1d12ec5ef1bd0944e78953776db034d1ee4a8c21a58ec1258db5e7ebd": {
		E: "png",
		P: []string{"Aegis Core RP2350A"},
	},
	"b8d31e760f09631c0a191039312e009a9143537be5df809af89765a1d35bb43c": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"b8fe65518f033d7f113797b6275df14196bf3246b05e6c3829fcdbb233fd4864": {
		E: "png",
		P: []string{"LoChord"},
	},
	"b9097851051b02492742ab529202b944a2cd24cb1b85754c6798688b2a9be473": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"b9201557ec539b7854be19a7a7245f7bf7bde1620c0d298dc76cd8a33d8e12d6": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"b96f499964b525539cd9960ad0f7af59ab319a294c196b616ccc14d4a19382c3": {
		E: "png",
		P: []string{"chamabochi"},
	},
	"b9a7c9ef357dee973c3a966b41999e4a942dd2830a7a884f53f7542ebb8424d3": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"ba02b30a30a7ade808972f1fe43691c750dd67be135aec98a0f2db6899b836d1": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"ba39f3029c23c9c2079fe1c4ffaa26e5beb47be8572fc0de5e50163bbc1f518e": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"ba4da9ac0c7520027e0837775a847f939e5014a42fa0fe61511682e2e228fa59": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"baecaa7aec350a1d98b30c755d9e7dfa3a8a9303a0528be681322c6041030985": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"bb1e3f41aed18ec230d1de0890309bda6e887aac981e5f1de2391a9442dcbe13": {
		E: "png",
		P: []string{"The OG Keyboard"},
	},
	"bb42fee54cf7b63ef44f5af742fdd3da0f9c0ba42904b5efc7e816ef0d44e2fa": {
		E: "webp",
		P: []string{"NFC-HackerCard"},
	},
	"bb97863f454419b9faa74555198b225901c3d0232ec59da8d1c72f9634f9248d": {
		E: "png",
		P: []string{"Canard"},
	},
	"bbee64a83208f3295a4ffa2d855925aa3118aba75cf71d68596733db9c9b9124": {
		E: "png",
		P: []string{"Canard"},
	},
	"bc1c2bc77a7ac1f10d7009d99592e651eb1bef349086d86bb615c942a1105c12": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"bc2271fa2eddd1bfab028057120e1678caee76286aa9062ffee28d4de56082e1": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"bc3d68d27d7900704ef5727b9d09cf6f88e56331beeba901b44b5df668569f84": {
		E: "png",
		P: []string{"Tetrapack"},
	},
	"bc6fa8fabd93013522adc899f28dbb9fac37ceee51ef95062e48aa52599d588f": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"bc73ef7ef753c9dcaba1c7141308b0c6fce8dc233791ed1efe47064dc29c8d57": {
		E: "jpg",
		P: []string{"FlippeFloppe"},
	},
	"bc83a515fda5d1f98ce3af4cca006879b6b9063250ebc8d9339dbc049245be30": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"bd6aa905792342ab7b22678508dfe859426b2569e9732c9e15bc80e0009f334e": {
		E: "png",
		P: []string{"The OG Keyboard"},
	},
	"bd701d09ca3770387580bd8d53a7d1fb76959d95d55dffea73743efa999eb644": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"bdfe6de5c55da4e15f45df33f754dace2dc8856d64a9e98a9eb581d0f390f6a7": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"be0fb26b40f3cb1906120a0bf42c0a50a6f1eaf55572adabfd829162e90f18ba": {
		E: "png",
		P: []string{"messenger"},
	},
	"be1e4e2161ed5d6665f3e3af10d1c16b83078403499ed9d4afde607e4dfb7f2b": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"be34ee732cc95cc45ff9c480ca123dd838cc2ff56240408846896592c00722ff": {
		E: "png",
		P: []string{"Dawcket"},
	},
	"be59f489ee856d932cd7fc6592f868e43143a80ea6976be3b6c5c10abae40707": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"be73dac333038463098e104d38fff64a13dfbbb8a30e8b099003399f189f0d99": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"bec9dd5211aeed5b4e480a47da73633d535425b7732b5ce41b5264003c0df9d3": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"bed65d2622d5e7aea1021511b45c796600a57a7e3603530254e4f1fcabed9fac": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"bee6d3b45e8bfd4bf1fa1141285fd20450f64c9030dff74e20667ac9a9cd6d32": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"bf43bafcaac5b0056b4d9f58ced4d5e544098e42f91d46fe5fc7e568d5d622c1": {
		E: "jpg",
		P: []string{"MindfieldMania"},
	},
	"bf4ff8707c666a504db12891a76c0ce1a1f0dc0c3de4e6c9710a77a25b5ae837": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"bfeefc32ae5e1606aae5a993168d9971fa883288881fd9a0cc4c5a025ceb8268": {
		E: "png",
		P: []string{"Totally original marble race"},
	},
	"c03d6e4fe07d15a457d232850113123bdc5b6c562e26b447116e828e693aeb64": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"c0c28bcc51db1125b9041e6edd03484a7b2349a15259ad851adc2d42400b5a32": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"c0c6b46961d5cfaf470ac9793c09e200a9195d3becf60de4e5aac406514a8111": {
		E: "gif",
		P: []string{"FlippeFloppe"},
	},
	"c0f7e54afa7de7f0e3826902e3b9433bc6af045d20b1bfe8385ee0e1c0c080ba": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"c10c57fe50ff332b7143b5ab2b2e968301f5eb4511ceebe5343d58082027c553": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"c180d4f8caa1b1cb96f433bac5f550461c3591bd9cff93239317113e625add73": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"c18180015a00feb1d3e3be72dd0589e8a41ddaec386f76fd3e0f0a35830adb0e": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"c18653a89644866f17a0e4f6c2eab2b0e1fc771238eb72000aebf325137700dd": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"c1a08904ca97516381347c31756efd049e4fd2387093ab662c29f340491eff28": {
		E: "png",
		P: []string{"The escape"},
	},
	"c1e6cadf094db295e245b2999f82739e840d44816c306369850438a111201c41": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"c2a4b9816f576fd4b7a292d6e81fa69db42684d1502d3d36e3207619d40b5ed2": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"c2a97898478c490155d7a1acbbf9812a225a998fb30572729adb0dd80d694fbc": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"c3c7050fe586da2774e323130e531ec93d4083c0fa762c400ebcf7724b1a172f": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"c3d9fa804c11ab100d68362954ba02a33a85dd58177db962427e95273cd3e9af": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"c44dabfa020ce146600ef86a2182375eb3bc1ba9ae03210ee119ac718be49ae4": {
		E: "png",
		P: []string{"Folder 📁 designed  pen box"},
	},
	"c45300a6c84d96392d1157774408e96a6361ad897a7b72086d9303c134282e4e": {
		E: "png",
		P: []string{"Bag_Tag"},
	},
	"c462de1a427755ceafa4ebf05c3dfd567c548754200cbdd41a17f7cd54dcbf57": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"c4c22da2fab5d4b3848ec61119668c372b43605c28a67c4e0c261409e7bbe319": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"c51da1ccb41f5050cdc6e4d418535d1d7d6c1c961c4f46db2a044c911dc8e0c7": {
		E: "png",
		P: []string{"Canard"},
	},
	"c5a1bfd7cd8d1e2a158506b8544394f0562c646b3fb90f647054d8b882b6263a": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"c65169368a13a02c7d21dab16e496dc2bb54bf5add99b128dc17d6c4c5b9444e": {
		E: "png",
		P: []string{"Dawcket"},
	},
	"c67dd1f9f31cf2ac94485356d3554a1e42a45419c97ea092dee026327f858c72": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"c67fc5f1f6c9117d5c70533ad4e98b95d908e9e7bda94f91c923f835429c5237": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"c6809c551aacaae270c069beef08a33499be5779af92edfe8f3aa769c007b05b": {
		E: "png",
		P: []string{"mini arcade machine"},
	},
	"c6df46fccfbf792f6bb9da0523c5b659a132fb079e74a95dd0d47de1a1b5a907": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"c6eed22de4a7aca5db8fbd7b820e55e6c19440bcb7bad3b9dcabfd70a47324df": {
		E: "png",
		P: []string{"Merbl run"},
	},
	"c716325a79b15f2a0b80b2f08b7be9e903104a140ac1d00fe8cea49673586f0a": {
		E: "png",
		P: []string{"midiboard"},
	},
	"c7167e3a8efaedeaaed73c1e20392ad62c690630de038633e53991e549c446c1": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"c741dc9113c841823ce0d1356c1f27793d4d13c9fb0afa92d39ef3ddf078b4fa": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"c76d6eded36c742df892ef87d5c3524e88ef5d269df0a6b5ace023cb2387c70e": {
		E: "png",
		P: []string{"Modular PI HAT"},
	},
	"c85fcc3240a4655a0ba09a0c07308a9b307bb97bc88bd1108ae2f05411c157a7": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"c887b06e231b9cf42aa68a1705bd68ef71edefae7eae196c734c9e7bcb59ae3b": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"c9466072d13578af1ca84464ae1874dc0b96cf30942366cbe00e44dcc8eeb341": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"c9d2c7042d07558227985a7d2004fdca61e15a9a1d5b5908c359dd1f7daabff6": {
		E: "png",
		P: []string{"PicoScout1"},
	},
	"ca5db23fc918eb6a4865e92c90c297144385bf212aec8381b36fc119889f373b": {
		E: "png",
		P: []string{"Calculator"},
	},
	"ca6f39e5cb101ca08683c48d3470af7d815794403b8d6df21c8e2b7d784600be": {
		E: "png",
		P: []string{"Pianonet"},
	},
	"cabb43e951dc9e957140f141b3f5c0313954fa6fa49f03618557431b2b06d5b0": {
		E: "png",
		P: []string{"C-Night"},
	},
	"cac3f1bffcfca93593b871856c101ad485e819ac8a79c6ab27657d6b3b5fbacb": {
		E: "png",
		P: []string{"Kryodo"},
	},
	"cb39e6420b467e6d868b9372f877532763ddbb51d322933a31de741c4732e31e": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"cb9b353255495ceed8f0e41b17486de284db3aa028009b8d29cc76703c5d8fc1": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"cb9dca566c59d8d44c5cb4677fdb29c8cad5e97f8a6803745c3b8c15e07c5330": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"cbef8b66cc22f70b4ffb064b9e0f8737169c0bdd0e321fc26b16e49b3302809c": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"cbfa1a213a0f714737284ff40b712f07a450c4bc0ef81b2b9661ae5fdd25d880": {
		E: "png",
		P: []string{"My display project"},
	},
	"cc111fc4f7de558621f11b5a02ae28fec9f414e9461402afe6684ac0658addd9": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"cc3092f664e4769275b5b900748b3666e1b94d3beade38ed2481a7cfa2faf20e": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"cc5ef8145d5a28d73f89c0f2a598d5cc48645ddd6dfdc5e589972eef19fdc84f": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"cc66d79120c4f4a75670d56c96722d7ebdff031f3b85c976f2da73d9fc5b8ec5": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"ccd3543ae081a2f84d0d4cc872bba4a31173cf9cde780b837c2e1a664560d69c": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"cced9dbb9fef3cb896bf4ed906ccc5349112c7764824e5c0c63702b5baaee6e1": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"ccf2e9327a1cd0832bfd2361b5d9e5fa3c47c30e0d81ad605b637e32b5849e9e": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"cd1790e7a138175d69ddbec83900cee75e789349d417cf3d52629534266121b3": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"cd30097e3297ff19507cef795d0187252804e823f2dd5fcc8f360e368f47d0a3": {
		E: "png",
		P: []string{"Meidi"},
	},
	"cd40cd0eaf83516e9d4c4d569876c9561084e80ad28ae17f6d21c2ffe8bf83e6": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"cd5c67ba274c54f77d4278a3fc6444bd6659434253aacc3847007da458ba4ed6": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"cdf08ba0d73cfd4d064abc9f5b2723e3e5fb6ce5444ceeffee41cecc6493dbfe": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"ce5dd164d8c72413c7fd916c972b958a38f9025d1a965f736949046f9df3d5b3": {
		E: "png",
		P: []string{"manual printer"},
	},
	"cee08b48b1c6556394f34a691e492c77e20248d8e569aead58dc48227061c46d": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"ceef89a36e3a6a06829f162ee83591b3228217279154be8eea09effe0fbc7167": {
		E: "png",
		P: []string{"LoChord"},
	},
	"cf06c9837667f20ee64d7ddd8f9f7768ff11f97544fda98a52e034d89e118f1c": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"cf0fbb4b85de8197dcb4f428a010c77851297a6f2707b11d7b676fe658a2d6cb": {
		E: "png",
		P: []string{"Oscilloscope"},
	},
	"cf1bd681d2ad27d0601759071ce8fb562f2ef409305a4f851f7c4731e19838f8": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"cf48a307d36be089c89968a80afc632f1fd2b1c2493b5274ce746604b83ba96f": {
		E: "jpg",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"cf542f9ecba37237a1d6762ea41e3b0e1aa5aaba067e86129ae2f0c86a716e32": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"cf689e66b7175e6b170632f1141fc938f491a99d9707602a7fc984dba1ddda16": {
		E: "png",
		P: []string{"split_keybboard"},
	},
	"cf953ab0a7408d4d4434b413bf135a68cbbb819b2f5b9af79073be0c32725ff5": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"cfb5088860be07024039e03425ce9f09a860559594985bb9fe8ff926607a44a8": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"cfdc88f9e474862e4aa0caa62a24a19f62e0a7cbd326bb272f5d64f1527290b1": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"cfde54611c21619b04ac62b2744d01ae6e239ae7c1897897790d63dfcdde4df0": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"cffee43cd4187d2f746218ab9cdd49b5d53dd9ae591176f4238a6b72eed90600": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"d014ba49dd1220e04bc264be6c3c1f327673ef3a81af7c169b05d530e057da88": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"d045a78b92a5222b32d07337be5ee62380fe632ab7f334a7d011f4ac1986981d": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"d0583f6a53df9930e688674c20256be9186579283a7bde629179c4371f5c3d7f": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"d0b8d51a1ce68ad2b2293f4961a5c300cea19c618776e722378064ee986754aa": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"d0c7f023dde8f7071689942a8aa561c805ca8339894bbd15f07757309d3bb09f": {
		E: "png",
		P: []string{"Canard"},
	},
	"d0d4ea70f878ea01068bc65ba2d75f10650148dd91f716e65fd02639c83b67d8": {
		E: "png",
		P: []string{"Dawcket"},
	},
	"d0f16c58cef7cbb1ce10be50d1f4d59e4800d8133dde6dcc84e0c6ae8b4458a7": {
		E: "png",
		P: []string{"C-Night"},
	},
	"d1e3e869ddcf695610325f4c85f0ebe44938872b72e2196273fce0ca8a045492": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"d1e4b4fbcbe7846af7dc741f23cf7edad1747e737b9b47c2585eb06b4c4f00c2": {
		E: "png",
		P: []string{"C-Night"},
	},
	"d2799f90b8cac1960a48832a9c724f4212b0a197be1aba39234ec70e2e553872": {
		E: "png",
		P: []string{"Turtle PCB"},
	},
	"d2b221685a28873cdcd05f7b260de5e28ab42593bef3a18cba4c35c9939bba76": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"d2c14018653ca2366e2210c2347e683b9c65e88258d330fefad5a977067454f8": {
		E: "png",
		P: []string{"messenger"},
	},
	"d327d792940d6109d69a24b5b03773f88d82c80f514825c95339b38bbf94cb9c": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"d3385338a36bc03634f34f074b711e782921d92647923ac2444ac1aa5dd2f65d": {
		E: "png",
		P: []string{"Triple Drift Desktop Synth"},
	},
	"d365dc9bff1906dcf446fa196f0787cccdc69061735e494275cd82c5c14f9a12": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"d37ecb20e2e259b8c09c9b5fe28d331e6417cac061b1f32130ed4558d90f2678": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"d3aa4db29713b74b513c2bd8dfb874b5c51c5c352b405363c069ccdf302e6ee6": {
		E: "png",
		P: []string{"midiboard"},
	},
	"d3bf35111cc13215fded2ac45d61679d3c36abbc5be40599502a13159a1d9cd0": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"d3cb2cef31a46a096085e63f81b5c3f138d65f11d4d88f04ab082e7fad8ccbfd": {
		E: "png",
		P: []string{"The OG Keyboard"},
	},
	"d3de029bee8f8b8fa4a065f2fd68874f9d2d78ff46e033526ac6942770e6af72": {
		E: "png",
		P: []string{"ESP32 Muse Gadget"},
	},
	"d42bf1a0fd264881d46dc3646e319afa5b7340f4a56da487770f8bfcb589ef5a": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"d431f8ba70faa5ec8c942b04f791cd05a8aebbb7e61f5657028c3bcf2bab3dd5": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"d43306090414e214866450f4751e77c81390d9c14ae5771d221494c4ecccdaaf": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"d4939b1b2579d69eba75a72628a2274a4053ef363f65b94428f8b07ef7af9299": {
		E: "png",
		P: []string{"Pianonet"},
	},
	"d4a6b6e05d4c3c5c60c064c685e80878d14c5cab2afe2dd0eb372c95dfaa5ffb": {
		E: "png",
		P: []string{"Starbie"},
	},
	"d541ef3997482c6f81f68e3faef144f18e2b2c6f20a54eed670d122a0a3bfa2c": {
		E: "png",
		P: []string{"Dawcket"},
	},
	"d583074762c5d6067fad9ac454c20c4eca3563cd55971ca0d3211dd45a815fa4": {
		E: "png",
		P: []string{"Mechanical Wall Clock"},
	},
	"d586532412ae72b47f9a53f6aef6c3fc72b42f69966fdf96cf2f670e8e416821": {
		E: "png",
		P: []string{"Starbie"},
	},
	"d5fd631c4b28653daa328a847c41618f3087f52997bad7bdc647cfaa242ed5ae": {
		E: "png",
		P: []string{"Orca"},
	},
	"d61cbfb2f6bf4a1990a4c347f39a962a52453ffa1760d749a48b761f5f83ef79": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"d668ead23b3c362468d14214e1cebc927f02ce8086d6be9b481b693d1d4918a2": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"d6908bfe8c8d9638e152ab11c061896b21459352d95f3b86f0ba3c30fc9a4c76": {
		E: "png",
		P: []string{"Stopwatch"},
	},
	"d693c3ee84985624be4d536fb414656b63039f2af676993f8127d33b50d5f965": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"d6bb95e312b75b48c5f5d6df23b5fa38cbfafdd1606540268fc02826c4fa6b31": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"d6c3d91abe12c4709e5128976a4aed3ed348ebdbcfab80f2c6f29fe8e15aa758": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"d713bc3c8399a8175658d7643db5a484f2be461ae04eeef5b44ddd2bb7617a64": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"d780f1dbf00c5ae0cb8ccf2fcd717fb629ef0fc84bdf21ee4841b7c9d9a351bf": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"d7cd5e848cce5fa2881986c7c00004357ad3f30cd246cffb5ceeeab59126664f": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"d7d1db90e2d63ea826ccb8b697bfed993d99e196450687f68bbd6ad6f9f387a5": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"d8179cfd48ea1dd5bfcc24bb8ddc1db5a41508a72ffa862025191e6076e16273": {
		E: "png",
		P: []string{"Keyboard"},
	},
	"d8adb978bf4a17900e4f9b42630b1a5ef9cb220d5bee8de8d37001fb4fabaeb0": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"d926800da16732cbade35de2aff906984d96bcbfc498a05e40bd741f2cdc3443": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"d9414ece7499766b318b54fb49f223851b26669b744d6d8d8a2673dc6f3c982a": {
		E: "png",
		P: []string{"Calculator"},
	},
	"d9849e7f11b758317847c0b1b0287edd93e55547608e958a68bc95239230377c": {
		E: "png",
		P: []string{"FlippeFloppe"},
	},
	"da6bae10e434aa5cd35f62e0c1d3ea0601c50eb9089d6a1f91bdd894a815430a": {
		E: "png",
		P: []string{"Orca"},
	},
	"da7ebab160b5ef55f48f0933bba5a6f1d25af4e1f245ac0788263b06fd36df57": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"dad25a0e8649a6a90885dc7ef98c4ff2450f03540957ac010cb4d1e23794e125": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"db252e06658a7c331e50e2e5d78bd20e0dada3884089c618a2a3bc4d7cdf5eb3": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"db453e596ea4231680a646c1bd56a3aa019b2b6f6ff483d4159f353525dfa88b": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"db6cfc7055e9dc0db6b0a20bbbc7ccac09e3329586a38fc05ccf7901f0731ab3": {
		E: "png",
		P: []string{"Orca"},
	},
	"db779ae8607074d4e570618038d041a0f8552888ff96540421827f29c27478ac": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"dbb5d4bdb1d9fabfd69480036843e35d8e628133839c3f082f5b80f80fadd688": {
		E: "png",
		P: []string{"Bag_Tag"},
	},
	"dc3fe389dd631cff18b92eaed07dd38f0f7f6ae9f710f3eeb4aae648da8bb07e": {
		E: "png",
		P: []string{"E-Paperify"},
	},
	"dc43c3be839ec699f502db6d99e97fdfb9cba1dc1c367173b4f559ab06b78c28": {
		E: "png",
		P: []string{"Mechanical Wall Clock"},
	},
	"dc4bc2b7ee1c7330cf77ae711d736456975ec12f640a20f0a0466d6cf2f7f28b": {
		E: "png",
		P: []string{"Focus Device"},
	},
	"dc843af3da59351089943a46cf43a0b3bae4813e3f7e0c31c3ec920f54b481db": {
		E: "jpg",
		P: []string{"Reflectle"},
	},
	"dc95c691639d6e6da864b5f7bcd1c5c86907638202fa266978523f32ed34f9c2": {
		E: "png",
		P: []string{"Merbl run"},
	},
	"dc9d010588965ff47693045b0301ecf39018ba47c9cd86a6731eccac37ca0fd5": {
		E: "png",
		P: []string{"Jackpad"},
	},
	"dcab575d4a97ba8fa3b93d3d58d70c3682b904645c3308935d29c8214cebc15c": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"dcb7ac97a390abce108f351432d50068d7606f1ebe7771c1dc5102ae30552bf8": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"dd0e4c20a149db521e879c6689865e6e7ccab9500d767b99bfe2ac742a2bbf6d": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"dd9452d6d22442d185d742c78d7ff6401598b9dad19eef663453823bf604791e": {
		E: "png",
		P: []string{"E-Paperify"},
	},
	"dd9d153f0074770501dcd45cc666d3669bbf494b66b1f901308ee3b406330eef": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"de0941a1e6efa28cadf7fd332a40a7c486601df440275f4b1654ac3e93c6ecf3": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"de7342b180b3d829de54f14179db69e86a88f94ca72450b6f14cfa5518e0d19f": {
		E: "png",
		P: []string{"Canard"},
	},
	"de9894c033b864543fc09e19f5baaf8d6b5ca80b562f2f5f2bcf4c117db36e56": {
		E: "png",
		P: []string{"Starbie"},
	},
	"deb6e464ec731448fe2c1aa4e4c5c27899ca31b41fb9a05b3e87ef887bc657b4": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"dec7c0bd0867fa33b633f79d61e3e47519154b910c7d6b5cece621ebd4dc8442": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"deec02c0cb1d716ed77fed829c30f697eeddafaba87bf07667a6c9179dea86f4": {
		E: "png",
		P: []string{"My display project"},
	},
	"df150384e7a025a1915100aeda25be8ad296d81ae9893f1f1bf31a76f9e6b355": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"df559cc557d0cd8952800a5118625b9a0cf94bd07e04a0771de7ec7d35f66a68": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"dfa8637eea08d00f96c8e63376a0e104d287ddc925616f3c296e9df316ef6c73": {
		E: "png",
		P: []string{"Orca"},
	},
	"e08a0d36014688a8050c0a2022fa97319d2616a287708c8d1e20d5a4cf8ca437": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"e09cf6c009a42aa34294fd75509822508a5a91dbf6a0aa4c0bf71d12e485e1ba": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"e0cee2ca36b37bac1cb8f49170a274c962211e53e0fb76c8b84f538f3109927c": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"e118cd2058a9b662948cd2700371c8cf8bbbd249245d84ba4c652278fa99d9bc": {
		E: "png",
		P: []string{"Pianonet"},
	},
	"e12aff75694765dd1eef8ec00d66eee4395e0fde783dc05bfe1e4935c71c72be": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"e1835c44de63225bc8f7373a0cfd5e1e43539c4dc86e2c6191f207c63935883b": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"e19f8a2de129a312e7097c171cf8408993b8b7ee161b9cd516574eda46cec511": {
		E: "jpg",
		P: []string{"Holographic Clock Display"},
	},
	"e1b37b3e5bea50c6b9f6ebdabc856c3f137efb13e1119434ede155015a300b4b": {
		E: "jpg",
		P: []string{"Midi Keyboard"},
	},
	"e1b6500818ca738d0996c92a29a04318efb223a9cc677a756067c7e9847a0a21": {
		E: "png",
		P: []string{"manual printer"},
	},
	"e1fd74f829e8ad0e34f7b949539ec04434fb6a4ac51c7977fbe619a9a4bda468": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"e292ea6c5a61861376a2c9329707e7668bb894df00d7bca3bbe5262946f89472": {
		E: "png",
		P: []string{"C-Night"},
	},
	"e2c178353b75b5b2388d727b3d78cf5b45a2cc6b2f22420e0a81675929936e1e": {
		E: "png",
		P: []string{"Orca"},
	},
	"e2d05aba532213d6d86e2be0960b2ed193873c052b70dcef10a2020a54dcf133": {
		E: "png",
		P: []string{"PicoScout1"},
	},
	"e2f13a4b0edbc91e10d3dae2c8daf2229b6627bc173c0c77b32703052e4595eb": {
		E: "png",
		P: []string{"manual printer"},
	},
	"e311f8b2eab1dfabada46fefb4425a6abdeec8ef31fd41235bdb90dac7848531": {
		E: "png",
		P: []string{"Stylus Synthesizer"},
	},
	"e3468e5f5535ba82354e23f502d45a3c3e9246f158bf4c4ff77819b1cdf50a97": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"e353277221ddde3479323792e8bac2719a4b19f0f29899f49ad0ec4d8e54f57b": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"e3654bc08dd7b8426c9320d251c76782083b6694276ea8b1a8767d24f98580a1": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"e40cf3add85f2a29438c04a28246e0c720ba1d93fe2633192232173547b7eadd": {
		E: "jpg",
		P: []string{"Turing Machine"},
	},
	"e446a215f8bd5d053817b1592ee68fedd7736d616608af1564ae5eff875e1148": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"e47838ed596649ea35d3836f10ec1d5a3dc111e47e15e88a6e32f8fe3deb8594": {
		E: "png",
		P: []string{"C-Night"},
	},
	"e482fa33d2bfc97598d0e37690ae8ec3a7ef80ac45fdb818f18ddfd0b622a828": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"e4924ecf7791361ddec641b1af7eedda09fd7869acfe8f1b0a99f167fb6f9177": {
		E: "png",
		P: []string{"Starbie"},
	},
	"e49c78dc7927cc432c5b001dde55142059975a93291d73b6b4c96574b12ea556": {
		E: "png",
		P: []string{"Turtle PCB"},
	},
	"e4a19142e80964f7dbfd9557c1eb771ef66d6de50ad11bb03c7a09b8eeb6ad3b": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"e4a27fbe7be37b7b598cf4ff0b9ec01e6e69343807dbdfa00b042d95a4d5a77f": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"e4f2e84a2f1b20d36d3f61d7efbfd14f7517257aca8c5f199ba94e332398e7cb": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"e501df91c76f0462a0155ca4e89e5022dadd8e9edc15b28250c82f7c987b8339": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"e514d7d8e6f45aba7d5769ec911a11ca6a29fbe957fe5601b7f0e2c380726b6d": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"e521511a1a463b12b395d5dd05d07a39dd83b0101ed20fee13cfb88a193cb99f": {
		E: "jpg",
		P: []string{"RGB Tiles"},
	},
	"e55087d5a92095347c1847faa6b814d930c8b787e6caf190ddc188b6d6145375": {
		E: "png",
		P: []string{"split_keybboard"},
	},
	"e574a86a989ce322e58589b669ba3f9b885e272c124f4eb0bc901184403b15bd": {
		E: "png",
		P: []string{"Canard"},
	},
	"e5a0c4b414dbe3ef9a2b32441ae4fe366669d6e8d1f0bfc65776d5f081e3a7bc": {
		E: "png",
		P: []string{"Starbie"},
	},
	"e5ba664fa92ee83ae0083c84dd83cf10c4972a4a69a42caf71059616bc4117ca": {
		E: "png",
		P: []string{"Dawcket"},
	},
	"e600329d5eebf589e8753b43eac62e45b1ba62f5efb20ef9984bf7c987bef0b5": {
		E: "png",
		P: []string{"Starbie"},
	},
	"e6291c377a9719926cd0c07c70a63b6d9adf1852db00da4a4b71db321f236fbe": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"e62fa70bf97a81eadd3431cf748e676341092d0bccc16a9bf023b14edb164c6c": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"e67558da2d03a6ed767d7540ec2951fa0feecc8eedb6847937c5c7a0da5cc9ed": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"e67e68e050a68046314512650ee9e087840be9e1c40dfe4c8e6f83348c827996": {
		E: "png",
		P: []string{"DicePopper"},
	},
	"e6b06e0cc91835c0dff520e77041f4ab2faa36125501f113c2d2690c7787e413": {
		E: "png",
		P: []string{"Turtle PCB"},
	},
	"e6bb98bbfab2e03ae40e1c8fecfe162a8fa68bbea0d5253750359eaf36b1cb4d": {
		E: "png",
		P: []string{"Oscilloscope"},
	},
	"e718e0654ffad7a88becb48ea19f4067fcdd4f71b3b23de00847d893957458c6": {
		E: "png",
		P: []string{"Keyboard"},
	},
	"e726ef685ccf337ecacee04545423b6d903a740d1f62898965f1c094eec96522": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"e734cf5e303a74b6aaaa6aa47054fe56015c35f624de198d9d7658562d511349": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"e78ebaa5e9492b8ffbadea42e370011208fae61ca3d65e795088853305272995": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"e79b8a13dcec3ff7d53b5a97549e4b1d02c96efa92ab635dc2f8437950302747": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"e7b840eb7fa526b3ccaaa959d792d7492607745830c059d94f0eac583a806dd8": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"e7dbed065b7226784b482a5950b2a58976ba99103d260e9253925336d17d348a": {
		E: "png",
		P: []string{"Dawcket"},
	},
	"e7e67e7e6177676941e45ab3c92dc8e8cba70cf4e65c8bb44c1a964c72af1951": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"e804b916f3ea88643e945ec1a03ad151e8710c83e8b5ee9222455234d84974b7": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"e83bc25c1f7d3f7f08ab3be959f78971e7f9e3f952a79429dd1a30ce6c693dbf": {
		E: "png",
		P: []string{"Midi Boardie"},
	},
	"e855850ee82571495fbe68daf83cd4f715165043bc09877d0c45359dda1f770b": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"e88383dbf215da367cedeb286c94f20e936dada6d07f6bf98d864093d5b00045": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"e8f21ca9adb233466c5b6f2efba9ee0270f25a99d2c7423165090428eeb489cc": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"e918ab33b27ab2a6809acefd20672ba0fcecceddbf7c1081908104dd26e36253": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"e963f22ad235b19fd6da5fcd73a8709f94b75666e8e6a8e918817f2dd15d8f0b": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"e96721b72fb744cb8984ac04535447fda9172c5996f55a478c847c98b9a322b3": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"e9a706f775aece62a3a59335cb3cb6dab19766ac1cd3bcd37fab4ea1d501b785": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"e9b584115a4ff941d296f820a99f387e05672dc0c2f129fed0b99154afddefb3": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"e9bf7bb5f32221cb6126d5216fc1d05778c2ff7d303523498ea5a0568d21220b": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"e9e8a71bdd411cfa26849779ac8d69f766c596269ad5c6435a7dcb063ce3a113": {
		E: "png",
		P: []string{"LoChord"},
	},
	"ea331a2d69fc355be8401bccfe7f1c3628be79e7fb3ed32ccc183e49a3f5c28c": {
		E: "png",
		P: []string{"simons_bread"},
	},
	"ea8d18c9ffe5c15d4058c20c279025d90fd00a4e6358775edc06cb79535d68f3": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"eaa81366db66813880defc6ddac61f0c00be1f3928389fb914bcb37bbc23c650": {
		E: "jpg",
		P: []string{"simons_bread"},
	},
	"eb0ff26560bd0fab6f94487d3f78fef767a0cf56c3f566de7c8dfb8f49861a13": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"eb31fa8b37d03d2652dd85ed7b2f67538a3c797b201e82bab54b61dbaa2966ba": {
		E: "png",
		P: []string{"Artemis II + Launchpad 39B"},
	},
	"eb38227a3b67ff322435bfc4ec90a8998b8cbf0458a1d46c9b48f75a1272c38b": {
		E: "jpg",
		P: []string{"FlippeFloppe"},
	},
	"eb5d868c48092ee39906211aef218e5903409ea8888386e9f4468552e57dd581": {
		E: "jpg",
		P: []string{"FlippeFloppe"},
	},
	"eb6864a3e98588c9acfd227ff3012224366bab2b2d628528b09a6f501a29e37c": {
		E: "png",
		P: []string{"Oscilloscope"},
	},
	"eb792da2d8c4725e458372a1adc9b72e55e8ac9453dd2548c53a275ae0232848": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"eb798a644e5e82660805320c0e8fe3fada813d91f49517c9e6e363c84867753a": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"eb82e20a55bba2f1de3c77b5b57140cf9a063843d56211e8e3099eca5cb45d7a": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"ebde851f948859fc89f663db6982da7c5cd32a180e56927cfd2d4109d57c4599": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"ebe4d3a4f0ae47493152219d4280b105fabc48d8855e726c6c5861fdb258d099": {
		E: "png",
		P: []string{"Starbie"},
	},
	"ebe8652cf8313110e70c87217cf0577e8aff211d8f89da32bfb0142597fb3a7c": {
		E: "png",
		P: []string{"ESP32 Muse Gadget"},
	},
	"ed0be15ef862ba7c828c3cc39e32b9b655a90275a317dcfe6d494f10b7a64c90": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"ed1151d43807c1a2ed6c9d70cb0c771b32b92944ddef5bd406b8957b4f523f92": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"ed5c04f1d51724bf7386fdf4cc21a200a8c0f43e5559e5f39da38a4f1200e82a": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"ed94c1105786484725346a8f46ff0a73ef54db667655b918983275da37f8a472": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"eddcc25a99c2bf5a8f44cb017551ba91bba2b60c7402c788e081c10ed60a656d": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"ee162cbda13ce40a20d1b60da3ca32a95525265fa4d3cd01920626ab71952776": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"ee38622989083b732ce26ab8b021c0f3f405714d2de4ea0ddf382e1aa5d61463": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"ee39874ceb8f4c4984e85d346fa4a06fcbfee5ffe8627202085e1bf2c4eb5ddb": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"ee94885395bbf8ab1bd4bd99714b4eb70553b51f12e0e32fa9213ce827e1e2cf": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"eeb26a4e732516c67279f3b0f81fdeae85c4dbc7a11dc46abc6ea0cd44753100": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"eed477bda6e502b9989da4f0084a0864d2cfb05c0b2ed57b013c7b9beac74eab": {
		E: "png",
		P: []string{"Light O' Sound"},
	},
	"ef98c9005a0bfc215a72fdbcbf306742dccc92b03c6e94c6a6e5399661253430": {
		E: "png",
		P: []string{"Canard"},
	},
	"efca96a22a1ffc12c72f2d2acc0c4f297f28ce162d7f6d8dce5910a7b46785dc": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"efd3cb458e440a36f1bae4fbd0d9dcf0df6b50fde202f5a1233062a7ee8cab30": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"efe7b3d40c2d89635a90b2a67b737a4d796f2a5efca2fdf6d116f20f3ebd4a4a": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"f04a27aee25b2b517a82d0a756e6627b6988c9ef06f57604c2fb42495c23f0a4": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"f058f971127987bf6c68470e47f59fce71d8b23e606b7f8965826bc97f1b0e5e": {
		E: "png",
		P: []string{"Meidi"},
	},
	"f066a60dd6ddda799d008d152c61f06fa64ae99323dbfe0d66993af25a241fb9": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"f0a142189b5e5ec1de70081a38a78f3e0c7346f8516a8e32003be40d7f724f3b": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"f0a30875f3fdc587732c0a7756c9411aa776f46d58963e4b64e6e5369636a1c5": {
		E: "png",
		P: []string{"SMART CHESS"},
	},
	"f17b98220c67fa0c5ab4b2acde83eebdbbc3f8232868c3142f01225ab324a4a8": {
		E: "png",
		P: []string{"Starbie"},
	},
	"f196e977c61f438326ce7b381bd6069dca4747118fe616c7ecb388b7a3b43fe9": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"f196ed766e2093028ed23097a5c67fd8458c30f36bafd830cb218f77fc3a042b": {
		E: "png",
		P: []string{"LoChord"},
	},
	"f1a1d796afaf6342f2764196ca396c134e53f67569c705f6dffcd0ba368a7fa6": {
		E: "png",
		P: []string{"Merbl run"},
	},
	"f1bd160c845dd7008782ffc95ecd02b75ea2ad9dc832f928abd3f5ec41f82ec5": {
		E: "png",
		P: []string{"Canard"},
	},
	"f1c583685b1bf2808cc2b66dd5862607f9fadbd0fd2e1c8f93d71788948b926f": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"f1d2a9e3bf4058c584a7de976cd8cbe73bd23d9826ee9e466f48acdae23a1040": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"f1f72d44cd631f33211de80d3549edd7f84e78c040c83c58aeec8ce173095f06": {
		E: "png",
		P: []string{"DAYFRAME"},
	},
	"f1fee109adb27a39dbc9a406f3ef157638da7c44a1ab2d518e2bb29841f540ea": {
		E: "png",
		P: []string{"Meidi"},
	},
	"f21e2c2bc5e956b0ddb8f7b4dbb66be7ccc616c12143b2dad91213b810da2115": {
		E: "png",
		P: []string{"Mechanical Wall Clock"},
	},
	"f22b83c5b15f3a9bc5a39b1fd7115cd118f3d9d31e98bd1a93150a1b5041d0b2": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"f2817b4da930b04c37954c86ae21f1f19e75ba93c2029997e681d43aabc1d4ae": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"f285ed0a3989b660db933f853cac908c530fa003ac5c7184e5f15edd2b68b7a9": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"f28c9294796443d9bfc788dc49e2018b1df50c2fbf0a31de60eb2a89dae269d2": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"f2fb98c7d3beae23f7c234a5c9fa0fa6b5bf46370d6870cb2e45814c7705e527": {
		E: "png",
		P: []string{"DJ Mixer"},
	},
	"f313d1f569fe78e49c84a1e7889cd4a250c7dd8c95d131388126a370bf687c12": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"f39157ec467b68269a8a087483edbf277561fd4505393836a737efce3084b3f3": {
		E: "png",
		P: []string{"Lora's Puck"},
	},
	"f3b1b003577090384f7b5aa42d6d4c36595680b2c371322cc89d94313ae57ec7": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"f3d673f4c50e5beb8b611966c775e8e36954582c1084ea36fb860d7eb8b482a0": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"f41b0a9d8ea70abde6924b6132d809734a0d7ed3f0dcf348819cc462921557b8": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"f42c146692e5105644dcf2c281c9aa5175e912f8c6389f67335b92e7bbcfea3f": {
		E: "png",
		P: []string{"Starbie"},
	},
	"f459c94d452c5d53732d9383f4475e49b83213b68fa69c2181cbfd59c3c18471": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"f48438d1e50e8ce4c83e07b19088d2944cc7be90625aec9999ab0c635be82afa": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"f4e185a3fb3311f70edc210e88f6403a6630f8f49e03521baf82ba5bafec7724": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"f5175053617828480962c9f17761645d4826d4919ff82e4d882b62f2a2784095": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"f545dcfd66a0a304aedadd85e450910128d1cdc5e6d894d7e63e6b018fcff871": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"f5759db5b374e574755afabd0a8f9f88d00ba2d991a659d01e4dbdaa5b688b0d": {
		E: "png",
		P: []string{"MIDI Pad"},
	},
	"f5b61ada845402ac2b3e5d6fb07c493586194d23c62b9b1af1f2bb6a9650804b": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"f5f1f71582d5fdc9c168ed9e2986cbb35d40c6608e3b290e7bdfa4c2fb7877b7": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"f5ffcfe1b0adc540f60a27ce4737ff7585453c1a70482513f5501fc18cb40b41": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"f65b142b91f333fdea53508b82c89890bff9a830952e14e430dbd9da1b57cb55": {
		E: "png",
		P: []string{"RFID Safe"},
	},
	"f708c11219b7d4bb236b721d4cbbd5a18731d59f809a3673ea9766102c1521dd": {
		E: "png",
		P: []string{"Bag_Tag"},
	},
	"f7868bb2bee8c56df18bb798e97f8b8a8715cf02940f47b7318c54c80ff8f1a8": {
		E: "png",
		P: []string{"Matrix audio visualizer"},
	},
	"f7a0bc7c6977c4bcf4fa0fa3142a4b0cbc10d8a47e6f3439c55da76182f16ad1": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"f7ce4a97ec082d7f5ceb5980fa5dd6b2f672d1995517771f094c6638ab46e361": {
		E: "png",
		P: []string{"The OG Keyboard"},
	},
	"f850b963e7e0bcf841adf6571a6b68f06c7da70d7b70f3960af2ba7e0aa8e795": {
		E: "png",
		P: []string{"Meidi"},
	},
	"f86d25688727626395300c98a55cb5ef1d5d1a883ed1ccc1fbc5a3821f338b5a": {
		E: "png",
		P: []string{"Cyberdeckie"},
	},
	"f8b5180eaeb07cf13951c4e190bfd595530c9cb6efcdbf4e4b076fe34d64cbec": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"f931c8951b3836c6a7871f6674ced8c09903379269911d496e206d1d23207b7e": {
		E: "png",
		P: []string{"C-Night"},
	},
	"f956b16fde60634f60f69b5894e24d4851db3b61c7e57df963ad6d048e75c16f": {
		E: "jpg",
		P: []string{"Reflectle"},
	},
	"f9870eadf1c88d5be02e08b70a5965fb420878a5a41ab539a396189e17626926": {
		E: "jpg",
		P: []string{"Reflectle"},
	},
	"f9fb962bdbe0ff7ba911da89965910263de70107ae3ae11de0c7c3dd88a07901": {
		E: "png",
		P: []string{"Kyuuby Deimos V1"},
	},
	"fa12b4e03b52b0c346701c5dbea95b35e285346408b5ed8987432b89b40f84c7": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"fa556bf2425765d5b4ac752b54fdb7bfa3774522f5f96f9db6ad9c3586651567": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"fa7e46c6b5450ed7152ee03c926006a09cec0f3bf117f791a0feff1bf4ca898b": {
		E: "png",
		P: []string{"Midi Keyboard"},
	},
	"fa9386ab98cea1c2367462bc910915cd08e3761b16674ef97fc2bd2e7315d270": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"faa121e5ea4a6de1acffd18747cc4f829262e1ca111bd02b43549e1201b069c4": {
		E: "png",
		P: []string{"Desk Dashboard"},
	},
	"faa61971b219732782e69d3ea90c8f89aeb4756c6cedc572d7371e4c29788ea5": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"fabca72a9e40fc9399028c80e7689b9e02cd8577f8b444f6e462b793ed0c3448": {
		E: "png",
		P: []string{"RGB Tiles"},
	},
	"fad8991a19ecb686bd02ab988bc313c5a8a15f1c9df368e0ca6e51682d006dbe": {
		E: "png",
		P: []string{"8 Bit Calculator"},
	},
	"fb1f61d0af35748453d40f4d08f3cd56df934cb58872b353d176d7a4eeb13df9": {
		E: "png",
		P: []string{"Orca"},
	},
	"fb2fcc922a37c3533aa7c87305d6a158420cb1e490dbcf68984eaceb0c000dc9": {
		E: "png",
		P: []string{"Kryodo"},
	},
	"fb5203dc331b56a3ebff91f38cbdb880bf72f4b06c520165a3f06cfbdf645482": {
		E: "png",
		P: []string{"mimimomo midi keyboard"},
	},
	"fb5db15d013b330bf992a5aa931296ad973516b08432a6310e55a489c9a0610d": {
		E: "png",
		P: []string{"Keyboard"},
	},
	"fb6913b3095cd5395c959f225ce10afb7d369039abdff0786ea4bac0be79da3f": {
		E: "png",
		P: []string{"Modular PI HAT"},
	},
	"fc06b323640d0a4f9d42125a9b5cb7f0f6193be8b3ac2d38e5443300befb9f0f": {
		E: "png",
		P: []string{"MindfieldMania"},
	},
	"fc31152331c7fae5e2adbe40a3168ff4abfa1c10cc1cafd7b7bdd4d7e47b01d1": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"fc32809daf74b93a3f05ab0af09a2863394ceaf922ba31d6a696e6568b7fcdb2": {
		E: "png",
		P: []string{"Pulse Halo"},
	},
	"fc53ec069b4d87cd685571d72d43aa9f2981677121bf343b6302f0b22db303b0": {
		E: "jpg",
		P: []string{"ClunkeySound"},
	},
	"fc8a0e9b50f6385059c3b84361d5c56f6044f989376a7f7585e6130cfd4f13bd": {
		E: "png",
		P: []string{"Modular PI HAT"},
	},
	"fc9c9f3ad38698e382d3f9f7e983d2d8d522979d4e0679632e8b6d6849fa9dd4": {
		E: "png",
		P: []string{"Lab Power Supply"},
	},
	"fcd6fc88613c0277f57f3a4a5c94b8478ce01f6b371cd4d91e68ca6a5d77afcb": {
		E: "jpg",
		P: []string{"ClunkeySound"},
	},
	"fcfb5a7290112a272e176664e717f6d05b706774d8628785dc734c2bf8eac2dd": {
		E: "png",
		P: []string{"Seizo Mini"},
	},
	"fd002b219df3ec17dc05111ca8bd9bf5589204e70cbe1cb06019e21a4e70d639": {
		E: "png",
		P: []string{"Seizo Screen"},
	},
	"fd74c0080ae7f3c83ec2ecbe4826c529b20a460987b3d15481f126d4b9f4cda1": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"fd986433d4e772720a421f399201d8ecfddad8c422baa7e3d74cef4c8f04f2e7": {
		E: "png",
		P: []string{"Orca"},
	},
	"fda0f2cfc30be28ff090d034a57c90279a1bcd08c2b06e9a18817aea6df2af9b": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"fdad38e43b424ee41074a4ee03d493c1dfa4f15256388ef1eb1a111b111d59e9": {
		E: "png",
		P: []string{"The Astronomy Files"},
	},
	"fdc4528733193882ae803c95c4fa035bd8934c17e3cea48dcd61be9b1a9b0e18": {
		E: "png",
		P: []string{"C-Night"},
	},
	"fdd4f6f2984690d9203d936f28edf5ed283206b8aa049d3de1350191a0e38845": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"fddad7177f40e34bd18ce40fd5d44e99f1ef9fd2cc542c2ff9b1e805fd4426c2": {
		E: "png",
		P: []string{"kiwo"},
	},
	"fde120627b02a351cbe36a5bd6046eb69852eba0dcc1e3b4a764b44c9d51ea80": {
		E: "jpg",
		P: []string{"FlippeFloppe"},
	},
	"fdf7162f081f67dcd882f39d9ceaba836aa4ac7ac3b2ab5bff8abdf5f3314592": {
		E: "png",
		P: []string{"TFT Mini console"},
	},
	"fe295e670a7980536e08f1ad121b14f825d303542551190d625d0959dbc13e18": {
		E: "png",
		P: []string{"Light O' Sound"},
	},
	"fe665f5cb466bc713b2d254a701435931492ea7a70b6a406d61541c82df1627e": {
		E: "png",
		P: []string{"E-reader"},
	},
	"fe692b06d6769fa6f725ed458a2da5e82d7eefdc50d03a7a175a7a3bcbdb3c00": {
		E: "png",
		P: []string{"C-Night"},
	},
	"fea4867bdeba87e6de18b9912dc0a79339be1a687f8c3fb6edd978e6dd6ed9a8": {
		E: "jpg",
		P: []string{"Hexbie: Starbie but HEXAGON"},
	},
	"feb92c8d216876e148c5c932acc1e1ea3949353e1a83f656eb90a4203f9bd900": {
		E: "png",
		P: []string{"Holographic Clock Display"},
	},
	"fec2908c859cf31604cf70f4d18c4d2acbdb29531b8a2b6a75c35e4c1f2fd416": {
		E: "png",
		P: []string{"PixxCraft"},
	},
	"fec4ed1906fe55549fa5b0de6d406a5d9f1b9b2847fdb9a5132b56a8cbad26fc": {
		E: "png",
		P: []string{"simons_bread"},
	},
	"fed6ee56aa1a6009aaf6f36456e2dd197944c4b1692a06daf4a066c88482dd9d": {
		E: "png",
		P: []string{"manual printer"},
	},
	"ff1cb54e078ec31ba5d7008052f9ac50fe3fc2543fb5467ff49acc33686befaa": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"ff25127dca13d7c5076a3b4c0a386149466e96ee2162ca359c582a7c741d2e86": {
		E: "png",
		P: []string{"Light O' Sound"},
	},
	"ff2d851fa7cd1aeffdea57ae68321cc49a7c8e6c2eeadc39cb0e18fc59449bbe": {
		E: "png",
		P: []string{"E-Paperify"},
	},
	"ff2d89f31dfe33690e05098267035e54efaec23bc6b24d2dbb8e3a60402aa241": {
		E: "png",
		P: []string{"Desk Annunciator Panel"},
	},
	"ff577e33f5d8df5046480a401963f4cd74f9490c9c292fb710ce2cb2be12695f": {
		E: "png",
		P: []string{"Reflectle"},
	},
	"ff856add0f40df2611691a76cba95354f593844ba871b5f194273785e727584b": {
		E: "png",
		P: []string{"Turing Machine"},
	},
	"ff8a92420f1e2fa0a6e8531daf04fe848a201019822665ef42e469baf93c82b3": {
		E: "png",
		P: []string{"Sri's Display"},
	},
	"ff9413ffe62fd9cced1f8b9e468f9cc76c1e7a111c3ae5b4bb5da3c4e83a6363": {
		E: "png",
		P: []string{"Seizo Noise"},
	},
	"ff96a91fd5ada7f4c09315b0ae0af6ad3dca7d4a644907aa00ca9b46e1fd5021": {
		E: "png",
		P: []string{"Starbie"},
	},
	"ffb9921cdd0c44af9db41bfafedaef7f7efa4192569704988e1ebb493559a90c": {
		E: "png",
		P: []string{"Enclosure for the KeyBad"},
	},
	"ffc0360a8e9fb8c5f6f44296a04c8f2a4477f17893ea6bcffdc9d506a7d11b2b": {
		E: "jpg",
		P: []string{"Calculator"},
	},
	"ffedd3dbf6a170a6b3d40e6d947c6046089db59f3bd58d48cd344d47eedab350": {
		E: "png",
		P: []string{"RFID Safe"},
	},
}
