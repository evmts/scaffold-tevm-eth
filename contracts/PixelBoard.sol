// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice One palette index per cell, in row-major order.
contract PixelBoard {
    uint8 public constant width = 28;
    uint8 public constant height = 16;
    uint256 public edits;
    event Painted(address indexed artist, uint8 x, uint8 y, uint8 color);
    event Restored(address indexed artist);

    bytes private constant ORIGINAL =
        hex"00000000000000000000000000000000000000000000000000000000"
        hex"00000000000002000000000404040404040000000000000000000000"
        hex"00000009000000000004040101010101010404000000000b00000000"
        hex"000009090900000004010101010101010101010400000b0b0b000200"
        hex"00000009000000000401010101010101010101040000000b00000000"
        hex"00000000000000040101010101010101010101020400000000000000"
        hex"00000000000001040101010404010101040401020400000001000000"
        hex"00000000000000040101010404010101040401020400000000000000"
        hex"0002000000000004010b0b0101010401010b0b020400000000000000"
        hex"00000000000000040101010101010101010101020400000009000000"
        hex"00000000060000040101010101010101010102020400000909090000"
        hex"00000006060600040101010204010102040102020400000009000000"
        hex"00000000060000040102020400040204000402040000000000000000"
        hex"00000000000000000404040000000400000004000001000000000000"
        hex"0001000000000b000002020202020202020202000000000000000000"
        hex"00000000000000000000000000000000000000000000000000000000";

    bytes private pixels = ORIGINAL;

    /// @notice All 448 palette indices, one byte per cell in row-major order.
    function board() external view returns (bytes memory) {
        return pixels;
    }

    /// @notice Read the palette index at a single coordinate.
    function pixel(uint8 x, uint8 y) external view returns (uint8) {
        return uint8(pixels[index(x, y)]);
    }

    /// @notice Set a cell at x (0–27) and y (0–15) to a palette index (0–15).
    function paint(uint8 x, uint8 y, uint8 color) public {
        require(color < 16, "Unknown color");
        pixels[index(x, y)] = bytes1(color);
        ++edits;
        emit Painted(msg.sender, x, y, color);
    }

    /// @notice Pair each cell (y × 28 + x) with a color. Both arrays must have the same length.
    function paintBatch(uint16[] calldata cells, uint8[] calldata colors) external {
        uint256 area = uint256(width) * height;
        require(cells.length != 0 && cells.length <= area, "Invalid batch size");
        require(cells.length == colors.length, "Missing colors");
        for (uint256 i; i < cells.length; ++i) {
            uint16 cell = cells[i];
            require(cell < area, "Outside the board");
            paint(uint8(cell % width), uint8(cell / width), colors[i]);
        }
    }

    /// @notice Reset the entire board to the original artwork.
    function restore() external {
        pixels = ORIGINAL;
        ++edits;
        emit Restored(msg.sender);
    }

    function index(uint8 x, uint8 y) private pure returns (uint256) {
        require(x < width && y < height, "Outside the board");
        return uint256(y) * width + x;
    }
}
