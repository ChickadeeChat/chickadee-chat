{
  "targets": [
    {
      "target_name": "win_tts",
      "sources": [
        "src/binding.cc"
      ],
      "include_dirs": [
        "<!@(node -p \"require('node-addon-api').include\")"
      ],
      "dependencies": [
        "<!(node -p \"require('node-addon-api').gyp\")"
      ],
      "defines": [
        "NAPI_VERSION=8"
      ],
      "conditions": [
        [
          "OS=='win'",
          {
            "libraries": [
              "windowsapp.lib"
            ],
            "msvs_settings": {
              "VCCLCompilerTool": {
                "ExceptionHandling": 1,
                "AdditionalOptions": ["/bigobj"]
              },
              "VCLinkerTool": {
                "LinkIncremental": 1,
                "OptimizeReferences": 2,
                "EnableCOMDATFolding": 2,
                "AdditionalOptions": ["/PDBALTPATH:%_PDB%"]
              }
            }
          }
        ]
      ]
    }
  ]
}
