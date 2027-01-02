Feature: Docker confines the native OpenAI client
  Scenario: The Linux controller requires pinned assets and a rootless systemd v2 daemon
    Then Docker requires complete asset identifiers and an explicit rootless capability

  Scenario: Guests receive only canonical isolated host paths and a positive identity
    Then Docker refuses invalid launch identities and overlapping or redirected mounts

  Scenario Outline: The exact arguments and observed container agree for each role
    Then Docker confines the "<role>" role with and without a dependency mount
    Examples:
      | role   |
      | build  |
      | review |

  Scenario: Docker may omit empty options but cannot change a bind
    Then Docker verifies both the requested binds and each effective mount

  Scenario Outline: An ARM64 image receives only its private Docker volume and bounded temporary mounts
    Then portable Docker confines the "<role>" role without host mounts
    Examples:
      | role   |
      | seed   |
      | build  |
      | review |

  Scenario: A Mac cannot start a guest with a substituted image, session or architecture
    Then portable Docker refuses substituted launch identities and non-ARM64 assets

  Scenario: Rebuilding the ARM64 guest uses the reviewed Debian packages
    Then the guest checks the signed snapshots before installing the pinned packages

  Scenario: The portable guest protects the private volume and the relay without a daemon or account
    Then the portable Docker guest passes at least 7 volume tests and 5 relay tests offline without skips

  Scenario: Inspection refuses a changed ARM64 container before accepting its work
    Then portable Docker refuses each of these altered observations
      | role   | fact    | field                                      | value                                          |
      | seed   | image   | Image                                      | "sha256:wrong"                                 |
      | build  | image   | Config.Image                               | "guest:latest"                                 |
      | build  | image   | State.Running                              | true                                           |
      | seed   | network | HostConfig.NetworkMode                     | "bridge"                                       |
      | review | network | NetworkSettings.Networks                   | {"host":{}}                                    |
      | build  | process | HostConfig.Init                            | true                                           |
      | review | process | HostConfig.SecurityOpt                     | ["no-new-privileges","apparmor=unconfined"]    |
      | seed   | process | HostConfig.SecurityOpt                     | ["no-new-privileges","seccomp=unconfined"]     |
      | build  | process | HostConfig.SecurityOpt                     | ["no-new-privileges","seccomp=unconfined"]     |
      | review | process | HostConfig.SecurityOpt                     | ["no-new-privileges","seccomp=unconfined"]     |
      | seed   | process | HostConfig.Privileged                      | true                                           |
      | build  | process | Config.User                                | "0:0"                                          |
      | build  | process | HostConfig.CapAdd                          | ["SYS_ADMIN"]                                  |
      | review | process | HostConfig.ReadonlyRootfs                  | false                                          |
      | seed   | mounts  | HostConfig.Binds                           | ["/:/host"]                                    |
      | seed   | mounts  | HostConfig.VolumesFrom                     | ["foreign"]                                    |
      | seed   | mounts  | HostConfig.VolumeDriver                    | "other"                                        |
      | build  | mounts  | HostConfig.Mounts.0.VolumeOptions          | {"DriverConfig":{"Options":{"device":"/"}}}    |
      | build  | mounts  | HostConfig.Mounts.0.BindOptions            | {"Propagation":"shared"}                       |
      | seed   | mounts  | HostConfig.Mounts.0.TmpfsOptions           | {"SizeBytes":1024}                             |
      | seed   | mounts  | HostConfig.Mounts.0.Source                 | "other"                                        |
      | build  | mounts  | HostConfig.Mounts.0.Target                 | "/other"                                       |
      | build  | mounts  | HostConfig.Mounts.0.Type                   | "bind"                                         |
      | review | mounts  | HostConfig.Mounts.0.ReadOnly               | false                                          |
      | seed   | mounts  | HostConfig.Mounts.0.ReadOnly               | true                                           |
      | review | mounts  | Mounts.0.RW                                | true                                           |
      | build  | mounts  | Mounts.0.Type                              | "bind"                                         |
      | seed   | mounts  | Mounts.0.Driver                            | "foreign"                                      |
      | build  | mounts  | Mounts.0.Name                              | "other"                                        |
      | seed   | mounts  | Mounts.0.Destination                       | "/tmp"                                         |
      | review | mounts  | Mounts.0.Propagation                       | "shared"                                       |
      | seed   | mounts  | Mounts.1                                   | {"Type":"bind","Source":"/"}                   |
      | build  | mounts  | HostConfig.Mounts.1                        | {"Type":"bind","Source":"/"}                   |
      | review | mounts  | Config.Volumes                             | {"/extra":{}}                                  |
      | build  | mounts  | HostConfig.Tmpfs                           | null                                           |
      | build  | mounts  | HostConfig.Tmpfs./workspace/steps          | "rw"                                           |
      | review | mounts  | HostConfig.Tmpfs./workspace                | "rw"                                           |
      | build  | limits  | HostConfig.MemorySwap                      | 0                                              |
      | review | client  | Config.Cmd                                 | ["-c","pass"]                                  |
      | seed   | client  | Config.Entrypoint                          | ["/bin/sh"]                                    |

  Scenario: Each altered observation independently refuses startup
    Then Docker refuses these individual changes and reports the failed fact
      | fact    | field                                        | value                       |
      | image   | Image                                        | "sha256:wrong"              |
      | image   | Name                                         | "/other"                    |
      | image   | Config.Image                                 | "node:latest"               |
      | image   | State.Running                                | true                        |
      | network | HostConfig.NetworkMode                       | "bridge"                    |
      | network | NetworkSettings.Networks                     | {"none":{},"bridge":{}}     |
      | network | NetworkSettings.Networks                     | []                          |
      | network | NetworkSettings.Networks                     | false                       |
      | network | NetworkSettings                              | []                          |
      | network | HostConfig.PublishAllPorts                   | true                        |
      | network | HostConfig.PortBindings                      | {"443/tcp":[]}              |
      | network | HostConfig.ExtraHosts                        | ["internal:127.0.0.1"]      |
      | network | HostConfig.Links                             | ["db"]                      |
      | network | HostConfig.Dns                               | ["127.0.0.1"]               |
      | network | HostConfig.DnsSearch                         | ["internal"]                |
      | network | HostConfig.Dns                               | false                       |
      | process | HostConfig.Privileged                        | true                        |
      | process | HostConfig.ReadonlyRootfs                    | false                       |
      | process | HostConfig.CapDrop                           | []                          |
      | process | HostConfig.CapAdd                            | ["NET_ADMIN"]               |
      | process | HostConfig.SecurityOpt                       | ["no-new-privileges"]       |
      | process | HostConfig.PidMode                           | "host"                      |
      | process | HostConfig.IpcMode                           | "host"                      |
      | process | HostConfig.CgroupnsMode                      | "host"                      |
      | process | HostConfig.UsernsMode                        | "host"                      |
      | process | HostConfig.Devices                           | [{"PathOnHost":"/dev/kvm"}] |
      | process | HostConfig.DeviceRequests                    | [{"Count":1}]               |
      | process | HostConfig.GroupAdd                          | ["root"]                    |
      | process | HostConfig.Sysctls                           | {"kernel.msgmax":"42"}      |
      | process | HostConfig.Init                              | false                       |
      | process | HostConfig.LogConfig.Type                    | "json-file"                 |
      | process | Config.User                                  | "0:0"                       |
      | mounts  | HostConfig.Binds                             | ["/:/host"]                 |
      | mounts  | HostConfig.VolumesFrom                       | ["db"]                      |
      | mounts  | HostConfig.Tmpfs                             | {"/tmp":"rw"}               |
      | mounts  | Mounts                                       | null                        |
      | mounts  | HostConfig.Mounts                            | {}                          |
      | mounts  | Mounts.0.Type                                | "volume"                    |
      | mounts  | Mounts.0.Source                              | "/"                         |
      | mounts  | Mounts.0.Destination                         | "/elsewhere"                |
      | mounts  | Mounts.1.RW                                  | true                        |
      | mounts  | Mounts.0.Propagation                         | "shared"                    |
      | mounts  | HostConfig.Mounts.0.Type                     | "volume"                    |
      | mounts  | HostConfig.Mounts.0.Source                   | "/"                         |
      | mounts  | HostConfig.Mounts.0.Target                   | "/elsewhere"                |
      | mounts  | HostConfig.Mounts.0.ReadOnly                 | true                        |
      | mounts  | HostConfig.Mounts.1.ReadOnly                 | false                       |
      | mounts  | HostConfig.Mounts.0.BindOptions.NonRecursive | false                       |
      | mounts  | HostConfig.Mounts.0.BindOptions.Propagation  | "shared"                    |
      | limits  | HostConfig.Memory                            | 0                           |
      | limits  | HostConfig.MemorySwap                        | 0                           |
      | limits  | HostConfig.NanoCpus                          | 0                           |
      | limits  | HostConfig.PidsLimit                         | 0                           |
      | client  | Config.Entrypoint                            | ["/bin/sh"]                 |
      | client  | Config.Cmd                                   | ["bash"]                    |
      | client  | Config.WorkingDir                            | "/"                         |
      | client  | Config.OpenStdin                             | false                       |
      | client  | Config.Tty                                   | true                        |

  Scenario Outline: A private staged delta is rejected unless bound to the original and permitted files
    Then the staged Docker delta fixture "<case>" never changes the original before host admission
    Examples:
      | case |
      | valid |
      | drift |
      | protected path |
      | traversal |
      | bad digest |
      | symlink parent |

  Scenario: Scoped relay delivers the complete half-closed response
    Then the isolated Docker relay preserves a half-closed response and removes its socket

  Scenario: The relay of the guest waits for a model that thinks in silence
    Then the guest relay delivers an answer that comes after a long silence and ends with its connection

  Scenario: The client of the guest waits for a model that thinks in silence
    Then the client of the Docker guest waits for its model as long as the host can

  Scenario: The client of the guest starts no other work than the task it is given
    Then the client of the Docker guest calls one model for one task, with the features of its version alone

  Scenario: Closed private staging can be removed without modifying the original
    Then the stopped private Docker stage can be removed without following a symlink

  Scenario: Guest directories can be released without touching protected mounts or symlinks
    Then guest-owned staging cleanup ignores protected mounts and symbolic links
