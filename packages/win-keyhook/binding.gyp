{
  "targets": [
    {
      "target_name": "win_keyhook",
      "sources": [
        "src/keyhook.cc"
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
              "user32.lib"
            ],
            "msvs_settings": {
              "VCCLCompilerTool": {
                "ExceptionHandling": 1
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
