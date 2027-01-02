# How TwinDesk 4's numbers were measured

Every speed in the README is here, with what it was measured on and what it leaves out. All of them come from a **test bench**: both ends ran
on one four-core Linux computer, and the network between them was made to behave like the one named. Two real devices add their own
screen, graphics chip and radio. Measured something else on yours? [Open an issue](https://github.com/InukaAsith/TwinDesk/issues) with the devices and the numbers.

## Screens: TdStream

1080p at 60 pictures a second, on a line with the timing of 5 GHz Wi-Fi, without a graphics card on either end. From a picture painted
on one side until it's seen on the other, the same way for both.

| | Half under | The slowest 5 % |
|---|---|---|
| **TwinDesk 4, TdStream** | **16 ms** | **21 to 24 ms** |
| Moonlight with Sunshine | 34 to 46 ms | 41 to 53 ms |

The README's **2.1×** is against Moonlight's best, 34 ms. With a graphics card both encode and decode in hardware, and the numbers will be
others. More in [tdstream.md](tdstream.md), with what was measured for touch.

**A phone's sound**, on such a line beside a 20 Mb/s picture: 22 ms from the phone's capture to the speaker's queue, and 49 before ([protocol.md](protocol.md)).

## Mouse and keyboard: TdV3

From a mouse on one X display to the pointer on another, without a network: what the programs themselves add. 2 January 2027, the middle of two runs.

| Half under, in ms | TwinDesk 4 | Barrier 2.4 |
|---|---|---|
| Crossing to the other computer | **1.5** | 11.0 |
| One move after a rest | **0.86** | 1.23 |
| A click | **0.72** | 0.91 |
| A key | **0.81** | 0.95 |
| A 1000 Hz mouse | **0.44** | 0.46 |

The crossing is with the edge's resistance off, as on a new install; with the old 120 px it's about 30 ms. Other programs of the kind
(Synergy, Deskflow, Input Leap) weren't measured.

    core/engine/test/kvmlatency.sh floor instant barrier

**85× against TwinDesk 3.4:** it waited 150 ms at the edge before the pointer crossed. Measured for that comparison, the crossing took 1.73 ms.

## Files: tdfast2

The code calls it fx2. Two programs, files in memory, checked with SHA-256 on the way. 2 January 2027, two rounds.

**Against scp and rsync:** a 1 GB file on one four-core Linux computer, encrypted, the middle of five runs (scp of three, rsync of two;
from the [release notes](release-4.0.0.md)). TwinDesk 4 **764 MB/s**, scp 516, rsync 517: 1.3 s, and 1.9.

**Against TwinDesk 3's engine** (its JavaScript, which `main` no longer has; the script measures TwinDesk 4's):

| | TwinDesk 4 | TwinDesk 3's engine |
|---|---|---|
| 400 MB, on a line capped at 800 Mb/s | 95 MB/s, 95 % of the line | 95 MB/s |
| 10,000 files of 10 KB, on the same line | **1.2 s** | 3.0 s |
| 300 MB, no cap | **885 to 938 MB/s** | 475 to 521 MB/s |

So a big file goes as fast as the network, and the new engine shows with many small files and on quick lines. The cap is a rate only: Wi-Fi's
own delays and losses come on top. LocalSend and others made for sending files weren't measured.

    RATE=800mbit core/engine/test/filespeed.sh

## Memory

In the tray TwinDesk 4 takes about **20 MB**: each of its programs' own memory added up, 21.6 MB on Windows Server 2022 and 22.9 on 2025. TwinDesk 3.4.2
took 654 MB, its programs' resident memory on Linux. That's the **32×**.

## Phone mirroring

No number yet: it runs on TdStream at up to 120 pictures a second, and hasn't been measured against scrcpy.
